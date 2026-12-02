// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFixtureServer } from './helpers/serverFixture';
import { ServerAuthStore, OWNER_USER_ID } from '../server/auth';
import { SyncDatabase } from '../server/db';
import { planChoreCompletion, planCompletionRemoval } from '../src/core/choreEngine';
import { mergeRecordsSafely } from '../src/core/sync';
import type { ChorePayload, LifeRecord } from '../src/core/types';

function sha256(buf: Buffer | Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeNoteRecord(
  id: string,
  workspaceId: string,
  deviceId: string,
  overrides: Record<string, unknown> = {}
) {
  const now = new Date().toISOString();
  return {
    id,
    workspaceId,
    type: 'note',
    title: `Note ${id}`,
    status: 'active',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    tags: [],
    payload: { content: `Body of ${id}` },
    rev: 1,
    deviceId,
    ...overrides,
  };
}

describe('Prompt 1.5 — Server Data Integrity and Access Hardening', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function startFixture(opts: { dataDir?: string; requireAuth?: boolean } = {}) {
    const dir = opts.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-p15-'));
    const srv = await buildFixtureServer({ dataDir: dir, requireAuth: opts.requireAuth ?? true });
    await srv.app.listen({ host: '127.0.0.1', port: 0 });
    const addr = srv.app.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;
    const stop = async (keepDir = false) => {
      srv.app.server.closeAllConnections();
      await srv.app.close();
      if (!keepDir && !opts.dataDir) fs.rmSync(dir, { recursive: true, force: true });
    };
    cleanups.push(() => stop(false));
    return { ...srv, dir, base, stop };
  }

  async function setupOwnerAndMembers(base: string, setupCode: string | undefined) {
    const setupRes = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupCode,
        ownerName: 'Owner',
        passphrase: 'OwnerStrongPassword99!',
        deviceId: 'dev_owner_1',
        deviceLabel: 'Owner Desktop',
      }),
    });
    expect(setupRes.status).toBe(200);
    const owner = (await setupRes.json()) as { token: string; tokenId: string; userId: string };

    const createMember = async (username: string, displayName: string, deviceId: string) => {
      const reg = await fetch(`${base}/api/users/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({ username, displayName, passphrase: `${displayName}StrongPass99!` }),
      });
      expect(reg.status).toBe(200);
      const signIn = await fetch(`${base}/api/users/signin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          passphrase: `${displayName}StrongPass99!`,
          deviceId,
          deviceLabel: `${displayName} Phone`,
        }),
      });
      expect(signIn.status).toBe(200);
      return (await signIn.json()) as {
        token: string;
        tokenId: string;
        user: { userId: string; privateWorkspaceId: string };
      };
    };

    const sarah = await createMember('sarah', 'Sarah', 'dev_sarah_1');
    const bob = await createMember('bob', 'Bob', 'dev_bob_1');
    return { owner, sarah, bob };
  }

  describe('AUDIT-004 & AUDIT-035 (prereq) — Immutable content-addressed blobs & workspace ACLs', () => {
    it('enforces immutable 64-char SHA-256 writes, preserves legacy reads, blocks legacy overwrites, handles concurrent uploads atomically, and isolates deduplicated private blobs', async () => {
      const { base, dir, setupCode } = await startFixture();
      const { owner, sarah, bob } = await setupOwnerAndMembers(base, setupCode);

      // 1. Seed a legacy short-identifier attachment directly on disk (simulating pre-SHA256 legacy install)
      const legacyId = 'abcdef0123456789';
      const legacyBytes = Buffer.from('legacy-immutable-attachment-content');
      const blobsDir = path.join(dir, 'blobs');
      fs.writeFileSync(path.join(blobsDir, `${legacyId}.bin`), legacyBytes);
      fs.writeFileSync(
        path.join(blobsDir, `${legacyId}.json`),
        JSON.stringify({ hash: legacyId, mimeType: 'application/octet-stream', name: 'legacy.bin', size: legacyBytes.length, createdAt: '2025-01-01T00:00:00.000Z' })
      );

      // Owner can still read legacy attachment
      const legacyRead = await fetch(`${base}/api/blobs/${legacyId}`, {
        headers: { Authorization: `Bearer ${owner.token}` },
      });
      expect(legacyRead.status).toBe(200);
      expect(Buffer.from(await legacyRead.arrayBuffer()).equals(legacyBytes)).toBe(true);

      // Unauthorized user cannot read legacy attachment simply by knowing its identifier
      const legacyUnauthorized = await fetch(`${base}/api/blobs/${legacyId}`, {
        headers: { Authorization: `Bearer ${sarah.token}` },
      });
      expect(legacyUnauthorized.status).toBe(403);

      // Attempting to overwrite existing legacy short identifier MUST be rejected (409) and preserve original bytes
      const legacyOverwrite = await fetch(`${base}/api/blobs/${legacyId}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/octet-stream' },
        body: Buffer.from('malicious-replacement-bytes'),
      });
      expect(legacyOverwrite.status).toBe(409);
      expect(fs.readFileSync(path.join(blobsDir, `${legacyId}.bin`)).equals(legacyBytes)).toBe(true);

      // Brand-new non-64-char short identifier MUST be rejected on PUT (400)
      const newShortId = '1122334455667788';
      const newShortPut = await fetch(`${base}/api/blobs/${newShortId}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/octet-stream' },
        body: Buffer.from('short-id-not-allowed'),
      });
      expect(newShortPut.status).toBe(400);
      expect(fs.existsSync(path.join(blobsDir, `${newShortId}.bin`))).toBe(false);

      // 2. Valid 64-char SHA-256 upload by Owner, followed by idempotent repeat preserving original metadata
      const contentA = Buffer.from('owner-private-photo-bytes-001');
      const hashA = sha256(contentA);
      const put1 = await fetch(`${base}/api/blobs/${hashA}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${owner.token}`,
          'Content-Type': 'image/png',
          'x-blob-name': 'original.png',
        },
        body: contentA,
      });
      expect(put1.status).toBe(200);
      const meta1 = ((await put1.json()) as { meta: { mimeType: string; name: string; createdAt: string } }).meta;

      // Re-upload identical bytes with a different MIME/name -> idempotent 200, MUST NOT overwrite stored metadata!
      const putRepeat = await fetch(`${base}/api/blobs/${hashA}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${owner.token}`,
          'Content-Type': 'image/svg+xml',
          'x-blob-name': 'tampered.svg',
        },
        body: contentA,
      });
      expect(putRepeat.status).toBe(200);
      const storedMetaAfterRepeat = JSON.parse(fs.readFileSync(path.join(blobsDir, `${hashA}.json`), 'utf8')) as {
        mimeType: string;
        name: string;
        createdAt: string;
      };
      expect(storedMetaAfterRepeat.mimeType).toBe('image/png');
      expect(storedMetaAfterRepeat.name).toBe('original.png');
      expect(storedMetaAfterRepeat.createdAt).toBe(meta1.createdAt);

      // Mismatched digest rejected (400) and existing blob untouched
      const badDigestPut = await fetch(`${base}/api/blobs/${hashA}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'image/png' },
        body: Buffer.from('different-content-same-url'),
      });
      expect(badDigestPut.status).toBe(400);
      expect(fs.readFileSync(path.join(blobsDir, `${hashA}.bin`)).equals(contentA)).toBe(true);

      // Prompt 1.6 review: bytes stored under a 64-char hash that do not hash to it are damage (for example an
      // interrupted write), not valid content. A verified upload repairs them; the damaged file is kept in
      // quarantine rather than deleted. (5.0.11 returned 409 here, which left the attachment unreadable forever.)
      const contentConflict = Buffer.from('legitimate-content-for-conflict-hash');
      const hashConflict = sha256(contentConflict);
      fs.writeFileSync(path.join(blobsDir, `${hashConflict}.bin`), Buffer.from('preexisting-different-bytes'));
      const conflictPut = await fetch(`${base}/api/blobs/${hashConflict}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/octet-stream' },
        body: contentConflict,
      });
      expect(conflictPut.status).toBe(200);
      expect(fs.readFileSync(path.join(blobsDir, `${hashConflict}.bin`)).equals(contentConflict)).toBe(true);
      const quarantined = fs.readdirSync(path.join(blobsDir, 'quarantine')).filter(f => f.startsWith(`${hashConflict}.bin.`));
      expect(quarantined).toHaveLength(1);
      expect(fs.readFileSync(path.join(blobsDir, 'quarantine', quarantined[0])).toString()).toBe('preexisting-different-bytes');

      // 3. Deduplication privacy:
      // Sarah does NOT have access to Owner's private blob just by knowing hashA
      expect((await fetch(`${base}/api/blobs/${hashA}`, { headers: { Authorization: `Bearer ${sarah.token}` } })).status).toBe(403);

      // Sarah legitimately uploads the SAME bytes (proving possession) into her own private workspace
      const sarahUploadSame = await fetch(`${base}/api/blobs/${hashA}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${sarah.token}`,
          'Content-Type': 'image/png',
          'x-blob-name': 'sarah-copy.png',
        },
        body: contentA,
      });
      expect(sarahUploadSame.status).toBe(200);
      // Both Owner and Sarah can now read hashA, metadata unchanged, and Bob STILL gets 403!
      expect((await fetch(`${base}/api/blobs/${hashA}`, { headers: { Authorization: `Bearer ${owner.token}` } })).status).toBe(200);
      expect((await fetch(`${base}/api/blobs/${hashA}`, { headers: { Authorization: `Bearer ${sarah.token}` } })).status).toBe(200);
      expect((await fetch(`${base}/api/blobs/${hashA}`, { headers: { Authorization: `Bearer ${bob.token}` } })).status).toBe(403);
      const metaAfterSarah = JSON.parse(fs.readFileSync(path.join(blobsDir, `${hashA}.json`), 'utf8')) as { name: string };
      expect(metaAfterSarah.name).toBe('original.png');

      // 4. Simultaneous concurrent uploads are atomic and leave zero temp files
      const concurrentBytes = Buffer.from('simultaneous-concurrent-upload-payload-xyz');
      const concurrentHash = sha256(concurrentBytes);
      const parallelResults = await Promise.all(
        Array.from({ length: 12 }, (_, idx) =>
          fetch(`${base}/api/blobs/${concurrentHash}`, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${owner.token}`,
              'Content-Type': 'application/octet-stream',
              'x-blob-name': `race-${idx}.bin`,
            },
            body: concurrentBytes,
          })
        )
      );
      expect(parallelResults.every((r) => r.status === 200)).toBe(true);
      expect(fs.readFileSync(path.join(blobsDir, `${concurrentHash}.bin`)).equals(concurrentBytes)).toBe(true);
      const leftoverTmp = fs.readdirSync(blobsDir).filter((f) => f.endsWith('.tmp'));
      expect(leftoverTmp).toEqual([]);
    });

    it('AUDIT-035 (prereq): rejects unauthorized x-workspace-id before writing to disk, enforces device restrictions, and revokes shared-workspace blob access', async () => {
      const { base, dir, setupCode } = await startFixture();
      const { owner, sarah, bob } = await setupOwnerAndMembers(base, setupCode);
      const blobsDir = path.join(dir, 'blobs');

      // Sarah tries to upload claiming Owner's ws_lab -> MUST be 403 BEFORE disk write!
      const badWsBytes = Buffer.from('unauthorized-workspace-blob-1');
      const badWsHash = sha256(badWsBytes);
      const sarahClaimLab = await fetch(`${base}/api/blobs/${badWsHash}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${sarah.token}`,
          'Content-Type': 'application/octet-stream',
          'x-workspace-id': 'ws_lab',
        },
        body: badWsBytes,
      });
      expect(sarahClaimLab.status).toBe(403);
      expect(fs.existsSync(path.join(blobsDir, `${badWsHash}.bin`))).toBe(false);

      // Owner cannot claim Sarah's private workspace either
      const ownerClaimSarah = await fetch(`${base}/api/blobs/${badWsHash}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${owner.token}`,
          'Content-Type': 'application/octet-stream',
          'x-workspace-id': sarah.user.privateWorkspaceId,
        },
        body: badWsBytes,
      });
      expect(ownerClaimSarah.status).toBe(403);
      expect(fs.existsSync(path.join(blobsDir, `${badWsHash}.bin`))).toBe(false);

      // Zero-access device token (allowedWorkspaces: []) cannot upload even when omitting x-workspace-id
      const pairCodeRes = await fetch(`${base}/api/auth/pair-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({ label: 'Zero', role: 'member', allowedWorkspaces: [] }),
      });
      const { code: zeroCode } = (await pairCodeRes.json()) as { code: string };
      const { token: zeroToken } = (await (
        await fetch(`${base}/api/auth/pair`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: zeroCode, deviceId: 'dev_zero_blob' }),
        })
      ).json()) as { token: string };

      const zeroUpload = await fetch(`${base}/api/blobs/${badWsHash}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${zeroToken}`, 'Content-Type': 'application/octet-stream' },
        body: badWsBytes,
      });
      expect(zeroUpload.status).toBe(403);
      expect(fs.existsSync(path.join(blobsDir, `${badWsHash}.bin`))).toBe(false);

      // Owner shares ws_family with Sarah as 'edit' -> Sarah can upload into ws_family, Bob cannot
      const shareRes = await fetch(`${base}/api/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          targetUserId: sarah.user.userId,
          resourceType: 'workspace',
          resourceId: 'ws_family',
          permission: 'edit',
          label: 'Family Workspace',
        }),
      });
      expect(shareRes.status).toBe(200);
      const { share } = (await shareRes.json()) as { share: { shareId: string } };

      const sharedBytes = Buffer.from('shared-family-workspace-photo');
      const sharedHash = sha256(sharedBytes);
      const sarahSharedPut = await fetch(`${base}/api/blobs/${sharedHash}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${sarah.token}`,
          'Content-Type': 'image/png',
          'x-workspace-id': 'ws_family',
        },
        body: sharedBytes,
      });
      expect(sarahSharedPut.status).toBe(200);
      expect((await fetch(`${base}/api/blobs/${sharedHash}`, { headers: { Authorization: `Bearer ${owner.token}` } })).status).toBe(200);
      expect((await fetch(`${base}/api/blobs/${sharedHash}`, { headers: { Authorization: `Bearer ${sarah.token}` } })).status).toBe(200);
      expect((await fetch(`${base}/api/blobs/${sharedHash}`, { headers: { Authorization: `Bearer ${bob.token}` } })).status).toBe(403);

      // Revoking ws_family removes Sarah's access to that shared-workspace blob while Owner keeps it!
      const revokeRes = await fetch(`${base}/api/shares/${share.shareId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${owner.token}` },
      });
      expect(revokeRes.status).toBe(200);
      expect((await fetch(`${base}/api/blobs/${sharedHash}`, { headers: { Authorization: `Bearer ${sarah.token}` } })).status).toBe(403);
      expect((await fetch(`${base}/api/blobs/${sharedHash}`, { headers: { Authorization: `Bearer ${owner.token}` } })).status).toBe(200);
    });
  });

  describe('AUDIT-009 — Shared edit permissions cannot delete or escalate ownership', () => {
    it('allows shared editors to make non-deletion edits while rejecting delete ops, deletedAt soft-deletes, tombstone status tricks, missing records, and ownership mutations before any DB write', async () => {
      const { base, syncDb, setupCode } = await startFixture();
      const { owner, sarah } = await setupOwnerAndMembers(base, setupCode);

      // Owner creates a note and shares it with Sarah ('edit')
      const baseRec = makeNoteRecord('shared_note_1', 'ws_personal', 'dev_owner_1', { title: 'Family Groceries' });
      const createRes = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [{ opId: 'op_create_shared', recordId: 'shared_note_1', operation: 'upsert', baseRev: 0, record: baseRec }],
        }),
      });
      expect(createRes.status).toBe(200);

      const grantRes = await fetch(`${base}/api/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          targetUserId: sarah.user.userId,
          resourceType: 'record',
          resourceId: 'shared_note_1',
          permission: 'edit',
        }),
      });
      expect(grantRes.status).toBe(200);

      // Legitimate non-deletion edit by Sarah succeeds
      const editOk = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_1',
          operations: [
            {
              opId: 'op_sarah_valid_edit',
              recordId: 'shared_note_1',
              operation: 'upsert',
              baseRev: 1,
              record: { ...baseRec, title: 'Family Groceries + Milk', status: 'done', rev: 2, deviceId: 'dev_sarah_1' },
            },
          ],
        }),
      });
      expect(editOk.status).toBe(200);
      expect(syncDb.getRecordById('shared_note_1')?.title).toBe('Family Groceries + Milk');
      const seqAfterValidEdit = syncDb.getCurrentSeq();

      // 1. Explicit operation: 'delete' with record body -> 403
      const delWithRec = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_1',
          operations: [
            {
              opId: 'op_sarah_del_1',
              recordId: 'shared_note_1',
              operation: 'delete',
              baseRev: 2,
              record: { ...baseRec, deletedAt: new Date().toISOString(), rev: 3, deviceId: 'dev_sarah_1' },
            },
          ],
        }),
      });
      expect(delWithRec.status).toBe(403);

      // 2. Explicit operation: 'delete' WITHOUT record body (previously fell through to owner branch!) -> 403
      const delNoRec = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_1',
          operations: [{ opId: 'op_sarah_del_2', recordId: 'shared_note_1', operation: 'delete', baseRev: 2 }],
        }),
      });
      expect(delNoRec.status).toBe(403);

      // 3. Soft-delete via upsert setting deletedAt -> 403
      const softDeleteUpsert = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_1',
          operations: [
            {
              opId: 'op_sarah_soft_del',
              recordId: 'shared_note_1',
              operation: 'upsert',
              baseRev: 2,
              record: { ...baseRec, deletedAt: new Date().toISOString(), rev: 3, deviceId: 'dev_sarah_1' },
            },
          ],
        }),
      });
      expect(softDeleteUpsert.status).toBe(403);

      // 4. Equivalent deletion fields (deleted: true, status: 'deleted' / 'trashed', tombstone: true) -> 403
      for (const [idx, trick] of [
        { deleted: true },
        { isDeleted: true },
        { tombstone: true },
        { status: 'deleted' },
        { status: 'trashed' },
      ].entries()) {
        const res = await fetch(`${base}/api/sync/push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
          body: JSON.stringify({
            deviceId: 'dev_sarah_1',
            operations: [
              {
                opId: `op_sarah_trick_${idx}`,
                recordId: 'shared_note_1',
                operation: 'upsert',
                baseRev: 2,
                record: { ...baseRec, ...trick, rev: 3, deviceId: 'dev_sarah_1' },
              },
            ],
          }),
        });
        expect(res.status, `Expected 403 for ${JSON.stringify(trick)}`).toBe(403);
      }

      // 5. Ownership / permission field escalation attempt -> 403
      const escalateOwner = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_1',
          operations: [
            {
              opId: 'op_sarah_escalate',
              recordId: 'shared_note_1',
              operation: 'upsert',
              baseRev: 2,
              record: { ...baseRec, ownerUserId: sarah.user.userId, rev: 3, deviceId: 'dev_sarah_1' },
            },
          ],
        }),
      });
      expect(escalateOwner.status).toBe(403);

      // 6. Batch containing [valid edit in private ws, unauthorized delete of shared record] rejects entire batch before writes!
      const mixedBatch = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_1',
          operations: [
            {
              opId: 'op_sarah_private_should_not_commit',
              recordId: 'sarah_private_uncommitted',
              operation: 'upsert',
              baseRev: 0,
              record: makeNoteRecord('sarah_private_uncommitted', sarah.user.privateWorkspaceId, 'dev_sarah_1'),
            },
            {
              opId: 'op_sarah_mixed_del',
              recordId: 'shared_note_1',
              operation: 'delete',
              baseRev: 2,
            },
          ],
        }),
      });
      expect(mixedBatch.status).toBe(403);
      expect(syncDb.getRecordById('sarah_private_uncommitted')).toBeNull();
      expect(syncDb.getRecordById('shared_note_1')?.deletedAt).toBeNull();
      expect(syncDb.getCurrentSeq()).toBe(seqAfterValidEdit);

      // 7. Owner CAN delete via operation: 'delete' without record body, Sarah CANNOT restore, Owner CAN restore!
      const ownerDel = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [{ opId: 'op_owner_del', recordId: 'shared_note_1', operation: 'delete', baseRev: 2 }],
        }),
      });
      expect(ownerDel.status).toBe(200);
      expect(syncDb.getRecordById('shared_note_1')?.deletedAt).toBeTruthy();

      const sarahRestore = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_1',
          operations: [
            {
              opId: 'op_sarah_restore_fail',
              recordId: 'shared_note_1',
              operation: 'upsert',
              baseRev: 3,
              record: { ...baseRec, deletedAt: null, rev: 4, deviceId: 'dev_sarah_1' },
            },
          ],
        }),
      });
      expect(sarahRestore.status).toBe(403);
      expect(syncDb.getRecordById('shared_note_1')?.deletedAt).toBeTruthy();

      const ownerRestore = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [
            {
              opId: 'op_owner_restore',
              recordId: 'shared_note_1',
              operation: 'upsert',
              baseRev: 3,
              record: { ...baseRec, deletedAt: null, rev: 4, deviceId: 'dev_owner_1' },
            },
          ],
        }),
      });
      expect(ownerRestore.status).toBe(200);
      expect(syncDb.getRecordById('shared_note_1')?.deletedAt).toBeNull();
    });
  });

  describe('AUDIT-010 — Authoritative workspace creation authorization & device narrowing', () => {
    it('restricts workspace creation to owned or explicitly edit-shared workspaces, narrows (never expands) via device allowedWorkspaces, and blocks cross-user private workspace injection', async () => {
      const { base, authStore, syncDb, setupCode } = await startFixture();
      const { owner, sarah, bob } = await setupOwnerAndMembers(base, setupCode);

      // 1. Sarah CANNOT create records in ws_personal, ws_lab, arbitrary ws_rogue, or Bob's private workspace
      for (const forbiddenWs of ['ws_personal', 'ws_lab', 'ws_rogue_unowned', bob.user.privateWorkspaceId]) {
        const res = await fetch(`${base}/api/sync/push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
          body: JSON.stringify({
            deviceId: 'dev_sarah_1',
            operations: [
              {
                opId: `op_sarah_bad_${forbiddenWs}`,
                recordId: `rec_bad_${forbiddenWs}`,
                operation: 'upsert',
                baseRev: 0,
                record: makeNoteRecord(`rec_bad_${forbiddenWs}`, forbiddenWs, 'dev_sarah_1'),
              },
            ],
          }),
        });
        expect(res.status, `Expected 403 for Sarah creating in ${forbiddenWs}`).toBe(403);
      }

      // 2. Owner CANNOT inject records into Sarah's private workspace either (symmetric privacy)
      const ownerInSarahWs = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [
            {
              opId: 'op_owner_in_sarah_ws',
              recordId: 'rec_owner_in_sarah',
              operation: 'upsert',
              baseRev: 0,
              record: makeNoteRecord('rec_owner_in_sarah', sarah.user.privateWorkspaceId, 'dev_owner_1'),
            },
          ],
        }),
      });
      expect(ownerInSarahWs.status).toBe(403);

      // 3. Owner shares ws_family ('edit') with Sarah -> Sarah CAN create there, Owner sees it, and revoking removes Sarah's access
      const wsShareRes = await fetch(`${base}/api/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          targetUserId: sarah.user.userId,
          resourceType: 'workspace',
          resourceId: 'ws_family',
          permission: 'edit',
        }),
      });
      expect(wsShareRes.status).toBe(200);
      const { share: wsShare } = (await wsShareRes.json()) as { share: { shareId: string } };

      const sarahCreateFamily = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_1',
          operations: [
            {
              opId: 'op_sarah_family_1',
              recordId: 'rec_family_from_sarah',
              operation: 'upsert',
              baseRev: 0,
              record: makeNoteRecord('rec_family_from_sarah', 'ws_family', 'dev_sarah_1', { title: 'Family Trip Plan' }),
            },
          ],
        }),
      });
      expect(sarahCreateFamily.status).toBe(200);

      // Owner sees the record created in Owner's ws_family
      const ownerPull = (await (
        await fetch(`${base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${owner.token}` } })
      ).json()) as { records: Array<{ id: string }> };
      expect(ownerPull.records.map((r) => r.id)).toContain('rec_family_from_sarah');

      // 4. Device restriction MUST NARROW, NEVER EXPAND user permissions!
      // Issue a restricted device token for Sarah scoped ONLY to Sarah's private workspace
      const restrictedCode = authStore.createPairingCode(
        'Sarah Restricted Tablet',
        'member',
        [sarah.user.privateWorkspaceId],
        10,
        sarah.user.userId
      );
      const restrictedDevice = authStore.redeemPairingCode(restrictedCode.code, 'dev_sarah_restricted');

      // Even though Sarah has an active 'edit' share on ws_family, her restricted device MUST NOT create in ws_family!
      const narrowCreate = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${restrictedDevice.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_restricted',
          operations: [
            {
              opId: 'op_narrow_fail',
              recordId: 'rec_narrow_fail',
              operation: 'upsert',
              baseRev: 0,
              record: makeNoteRecord('rec_narrow_fail', 'ws_family', 'dev_sarah_restricted'),
            },
          ],
        }),
      });
      expect(narrowCreate.status).toBe(403);
      expect(syncDb.getRecordById('rec_narrow_fail')).toBeNull();

      // Restricted device MUST NOT pull ws_family records either
      const narrowPull = (await (
        await fetch(`${base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${restrictedDevice.token}` } })
      ).json()) as { records: Array<{ id: string }> };
      expect(narrowPull.records.map((r) => r.id)).not.toContain('rec_family_from_sarah');

      // Conversely, a device token listing ws_personal for Sarah MUST NOT expand Sarah's user permissions!
      const overBroadCode = authStore.createPairingCode('Misconfigured Token', 'member', ['ws_personal'], 10, sarah.user.userId);
      const overBroadDevice = authStore.redeemPairingCode(overBroadCode.code, 'dev_sarah_overbroad');
      const expandAttempt = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${overBroadDevice.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_overbroad',
          operations: [
            {
              opId: 'op_expand_fail',
              recordId: 'rec_expand_fail',
              operation: 'upsert',
              baseRev: 0,
              record: makeNoteRecord('rec_expand_fail', 'ws_personal', 'dev_sarah_overbroad'),
            },
          ],
        }),
      });
      expect(expandAttempt.status).toBe(403);

      // Spoofed ownerUserId in Sarah's own workspace must be rejected
      const spoofOwner = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarah.token}` },
        body: JSON.stringify({
          deviceId: 'dev_sarah_1',
          operations: [
            {
              opId: 'op_spoof_owner',
              recordId: 'rec_spoof_owner',
              operation: 'upsert',
              baseRev: 0,
              record: makeNoteRecord('rec_spoof_owner', sarah.user.privateWorkspaceId, 'dev_sarah_1', {
                ownerUserId: OWNER_USER_ID,
              }),
            },
          ],
        }),
      });
      expect(spoofOwner.status).toBe(403);

      // Revoking ws_family cleanly revokes Sarah's access to records she created in ws_family
      const revokeWs = await fetch(`${base}/api/shares/${wsShare.shareId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${owner.token}` },
      });
      expect(revokeWs.status).toBe(200);
      const sarahPullAfterRevoke = (await (
        await fetch(`${base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${sarah.token}` } })
      ).json()) as { records: Array<{ id: string }>; revokedRecordIds: string[] };
      expect(sarahPullAfterRevoke.records.map((r) => r.id)).not.toContain('rec_family_from_sarah');
      expect(sarahPullAfterRevoke.revokedRecordIds).toContain('rec_family_from_sarah');
    });

    it('migrates legacy records lacking explicit workspace ownership safely without granting unauthorized member ownership', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-legacy-ws-'));
      cleanups.push(async () => fs.rmSync(tmpDir, { recursive: true, force: true }));

      const sdb = new SyncDatabase(tmpDir);
      try {
        const now = new Date().toISOString();
        // Seed legacy record with NULL owner_user_id in custom owner workspace ws_legacy_shop
        sdb.getRawDb().prepare(
          'INSERT INTO records (id, workspace_id, owner_user_id, type, rev, seq, device_id, updated_at, deleted_at, json_data) VALUES (?, ?, NULL, ?, 1, 1, ?, ?, NULL, ?)'
        ).run(
          'rec_legacy_1',
          'ws_legacy_shop',
          'note',
          'legacy_dev',
          now,
          JSON.stringify(makeNoteRecord('rec_legacy_1', 'ws_legacy_shop', 'legacy_dev'))
        );

        const auth1 = new ServerAuthStore(sdb.getRawDb(), true);
        const setupCode = auth1.issueInitialSetupCode()!;
        auth1.setupOwner(setupCode, 'Owner', 'OwnerPassphrase99!', 'dev_owner');
        const sarah = auth1.createUserAccount({ username: 'sarah', displayName: 'Sarah', passphrase: 'SarahPassphrase99!' });

        // Re-initialize ServerAuthStore (simulating server restart/upgrade migration)
        const auth2 = new ServerAuthStore(sdb.getRawDb(), true);
        expect(auth2.resolveWorkspaceOwner('ws_legacy_shop')).toBe(OWNER_USER_ID);
        expect(auth2.resolveWorkspaceOwner(sarah.privateWorkspaceId)).toBe(sarah.userId);
      } finally {
        sdb.close();
      }
    });
  });

  describe('AUDIT-036 — Share removal authorizes before targeted queries and avoids getAllRecords()', () => {
    it('rejects unauthorized share removal with uniform response before scanning records or advancing seq, and uses indexed queries for authorized revocation', async () => {
      const { base, syncDb, setupCode } = await startFixture();
      const { owner, sarah, bob } = await setupOwnerAndMembers(base, setupCode);

      // Populate 40 unrelated notes + 1 family event + 1 workspace note + 1 shopping item
      const ops = Array.from({ length: 40 }, (_, i) => ({
        opId: `op_bulk_${i}`,
        recordId: `rec_bulk_${i}`,
        operation: 'upsert' as const,
        baseRev: 0,
        record: makeNoteRecord(`rec_bulk_${i}`, 'ws_personal', 'dev_owner_1'),
      }));
      ops.push(
        {
          opId: 'op_cal_1',
          recordId: 'rec_cal_1',
          operation: 'upsert',
          baseRev: 0,
          record: makeNoteRecord('rec_cal_1', 'ws_personal', 'dev_owner_1', {
            type: 'event',
            sharedWithAll: true,
            payload: { calendarId: 'cal_family', startDate: '2026-12-05' },
          }),
        },
        {
          opId: 'op_ws_1',
          recordId: 'rec_ws_1',
          operation: 'upsert',
          baseRev: 0,
          record: makeNoteRecord('rec_ws_1', 'ws_family', 'dev_owner_1'),
        },
        {
          opId: 'op_groc_1',
          recordId: 'rec_groc_1',
          operation: 'upsert',
          baseRev: 0,
          record: makeNoteRecord('rec_groc_1', 'ws_personal', 'dev_owner_1', { type: 'grocery_item' }),
        }
      );
      expect(
        (
          await fetch(`${base}/api/sync/push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
            body: JSON.stringify({ deviceId: 'dev_owner_1', operations: ops }),
          })
        ).status
      ).toBe(200);

      // Owner grants calendar share + grocery collection share to Sarah
      const calShare = (await (
        await fetch(`${base}/api/shares`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
          body: JSON.stringify({ targetUserId: sarah.user.userId, resourceType: 'calendar', resourceId: 'cal_family', permission: 'read' }),
        })
      ).json()) as { share: { shareId: string } };
      const shopShare = (await (
        await fetch(`${base}/api/shares`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
          body: JSON.stringify({ targetUserId: sarah.user.userId, resourceType: 'collection', resourceId: 'shopping', permission: 'read' }),
        })
      ).json()) as { share: { shareId: string } };

      const getAllSpy = vi.spyOn(syncDb, 'getAllRecords');
      const seqBefore = syncDb.getCurrentSeq();

      // Unauthorized user (Bob) tries to delete Owner->Sarah's share vs a non-existent share
      const unauthDel = await fetch(`${base}/api/shares/${calShare.share.shareId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${bob.token}` },
      });
      const missingDel = await fetch(`${base}/api/shares/shr_doesnotexist`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${bob.token}` },
      });
      expect(unauthDel.status).toBe(404);
      expect(missingDel.status).toBe(404);
      expect(await unauthDel.json()).toEqual(await missingDel.json());
      expect(getAllSpy).not.toHaveBeenCalled();
      expect(syncDb.getCurrentSeq()).toBe(seqBefore);

      // Member (Bob) cannot grant shares for Owner's workspace or record
      const unauthGrantWs = await fetch(`${base}/api/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bob.token}` },
        body: JSON.stringify({ targetUserId: sarah.user.userId, resourceType: 'workspace', resourceId: 'ws_personal', permission: 'edit' }),
      });
      expect(unauthGrantWs.status).toBe(403);
      expect(syncDb.getCurrentSeq()).toBe(seqBefore);

      // Authorized Owner revokes ONLY calShare -> MUST NOT call getAllRecords(), MUST keep shopShare active!
      const authDel = await fetch(`${base}/api/shares/${calShare.share.shareId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${owner.token}` },
      });
      expect(authDel.status).toBe(200);
      expect((await authDel.json()) as { revokedRecordCount: number }).toMatchObject({ ok: true, revokedRecordCount: 1 });
      expect(getAllSpy).not.toHaveBeenCalled();

      const sarahPull = (await (
        await fetch(`${base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${sarah.token}` } })
      ).json()) as { records: Array<{ id: string }>; revokedRecordIds: string[] };
      expect(sarahPull.revokedRecordIds).toEqual(['rec_cal_1']);
      expect(sarahPull.records.map((r) => r.id)).toEqual(['rec_groc_1']);
      expect(shopShare.share.shareId).toBeTruthy();
    });
  });

  describe('AUDIT-014 (prereq) — Authoritative server-derived deviceId prevents spoofing', () => {
    it('ignores spoofed client deviceId in sync push body and record payload so conflict detection and attribution remain accurate', async () => {
      const { base, syncDb, setupCode } = await startFixture();
      const { owner } = await setupOwnerAndMembers(base, setupCode);

      // Sign in second Owner device (dev_owner_2)
      const secondSignIn = (await (
        await fetch(`${base}/api/auth/signin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passphrase: 'OwnerStrongPassword99!', deviceId: 'dev_owner_2', deviceLabel: 'Owner Phone' }),
        })
      ).json()) as { token: string };

      // Device 1 creates note rev 1
      expect(
        (
          await fetch(`${base}/api/sync/push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
            body: JSON.stringify({
              deviceId: 'dev_owner_1',
              operations: [
                {
                  opId: 'op_d1_create',
                  recordId: 'rec_dev_test',
                  operation: 'upsert',
                  baseRev: 0,
                  record: makeNoteRecord('rec_dev_test', 'ws_personal', 'dev_owner_1', { title: 'Original from D1' }),
                },
              ],
            }),
          })
        ).status
      ).toBe(200);

      // Device 2 pushes a stale update (baseRev: 0) while SPOOFING deviceId: 'dev_owner_1' in BOTH body and record!
      const spoofedStale = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secondSignIn.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [
            {
              opId: 'op_d2_spoof_stale',
              recordId: 'rec_dev_test',
              operation: 'upsert',
              baseRev: 0,
              record: makeNoteRecord('rec_dev_test', 'ws_personal', 'dev_owner_1', { title: 'Clobbered by Spoofed D2', rev: 2 }),
            },
          ],
        }),
      });
      expect(spoofedStale.status).toBe(200);
      const staleJson = (await spoofedStale.json()) as { conflicts: Array<{ recordId: string }> };
      // MUST detect conflict because principal.deviceId is 'dev_owner_2' !== 'dev_owner_1'!
      expect(staleJson.conflicts).toHaveLength(1);
      expect(syncDb.getRecordById('rec_dev_test')?.title).toBe('Original from D1');

      // Device 2 creates a fresh note while spoofing deviceId: 'dev_owner_1' -> stored record MUST record 'dev_owner_2'!
      const spoofedCreate = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secondSignIn.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [
            {
              opId: 'op_d2_spoof_new',
              recordId: 'rec_dev_new',
              operation: 'upsert',
              baseRev: 0,
              record: makeNoteRecord('rec_dev_new', 'ws_personal', 'dev_owner_1', { title: 'Spoofed Creator' }),
            },
          ],
        }),
      });
      expect(spoofedCreate.status).toBe(200);
      expect(syncDb.getRecordById('rec_dev_new')?.deviceId).toBe('dev_owner_2');
    });
  });

  describe('Server Data Integrity — Canonical validation, transaction rollback, idempotency, and restart persistence', () => {
    it('rejects malformed sync payloads while accepting valid legacy optional-field records', async () => {
      const { base, setupCode } = await startFixture();
      const { owner } = await setupOwnerAndMembers(base, setupCode);

      // Invalid payloads -> 400
      const invalidBodies = [
        { deviceId: 'dev_owner_1', operations: 'not-an-array' },
        { deviceId: 'dev_owner_1', operations: [{ opId: '', recordId: 'r1', operation: 'upsert', baseRev: 0, record: makeNoteRecord('r1', 'ws_personal', 'dev_owner_1') }] },
        { deviceId: 'dev_owner_1', operations: [{ opId: 'op_m1', recordId: 'r1', operation: 'upsert', baseRev: 0 }] }, // upsert without record
        { deviceId: 'dev_owner_1', operations: [{ opId: 'op_m2', recordId: 'r1', operation: 'upsert', baseRev: 0, record: makeNoteRecord('r2', 'ws_personal', 'dev_owner_1') }] }, // recordId !== record.id
        { deviceId: 'dev_owner_1', operations: [{ opId: 'op_m3', recordId: 'r1', operation: 'invalid_op', baseRev: 0, record: makeNoteRecord('r1', 'ws_personal', 'dev_owner_1') }] },
        { deviceId: 'dev_owner_1', operations: [{ opId: 'op_m4', recordId: 'r1', operation: 'upsert', baseRev: -1, record: makeNoteRecord('r1', 'ws_personal', 'dev_owner_1') }] },
        { deviceId: 'dev_owner_1', operations: [{ opId: 'op_m5', recordId: 'r1', operation: 'upsert', baseRev: 0, record: makeNoteRecord('r1', 'ws_personal', 'dev_owner_1', { payload: ['not-an-object'] }) }] },
      ];
      for (const body of invalidBodies) {
        const res = await fetch(`${base}/api/sync/push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
          body: JSON.stringify(body),
        });
        expect(res.status, `Expected 400 for ${JSON.stringify(body)}`).toBe(400);
      }

      // Valid older-format record missing optional fields (tags, links, deletedAt, fieldUpdatedAt) MUST succeed (200)
      const now = new Date().toISOString();
      const legacyRes = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [
            {
              opId: 'op_legacy_ok',
              recordId: 'rec_legacy_minimal',
              operation: 'upsert',
              baseRev: 0,
              record: {
                id: 'rec_legacy_minimal',
                workspaceId: 'ws_personal',
                type: 'note',
                title: 'Legacy Minimal Note',
                status: 'active',
                createdAt: now,
                updatedAt: now,
                payload: { content: 'Still compatible' },
                rev: 1,
                deviceId: 'dev_owner_1',
              },
            },
          ],
        }),
      });
      expect(legacyRes.status).toBe(200);
    });

    it('rolls back entire multi-op push transaction on mid-batch failure without advancing seq or marking applied_ops, and handles out-of-order replay safely', async () => {
      const { base, syncDb, setupCode } = await startFixture();
      const { owner } = await setupOwnerAndMembers(base, setupCode);
      const rawDb = syncDb.getRawDb();

      const seqBefore = syncDb.getCurrentSeq();
      // Deterministic failure injection on second record insert inside SQLite transaction
      rawDb.exec(`
        CREATE TRIGGER fail_second_record
        BEFORE INSERT ON records
        WHEN NEW.id = 'rec_fail_2'
        BEGIN
          SELECT RAISE(ABORT, 'injected_mid_batch_failure');
        END;
      `);

      const failedPush = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [
            { opId: 'op_tx_1', recordId: 'rec_ok_1', operation: 'upsert', baseRev: 0, record: makeNoteRecord('rec_ok_1', 'ws_personal', 'dev_owner_1') },
            { opId: 'op_tx_2', recordId: 'rec_fail_2', operation: 'upsert', baseRev: 0, record: makeNoteRecord('rec_fail_2', 'ws_personal', 'dev_owner_1') },
          ],
        }),
      });
      expect(failedPush.status).toBe(500);
      // Verify complete rollback: neither record saved, seq unchanged, neither opId recorded!
      expect(syncDb.getRecordById('rec_ok_1')).toBeNull();
      expect(syncDb.getRecordById('rec_fail_2')).toBeNull();
      expect(syncDb.getCurrentSeq()).toBe(seqBefore);
      expect(rawDb.prepare('SELECT 1 FROM applied_ops WHERE op_id = ?').get('op_tx_1')).toBeUndefined();
      expect(rawDb.prepare('SELECT 1 FROM applied_ops WHERE op_id = ?').get('op_tx_2')).toBeUndefined();

      // Remove injected failure and retry the exact same opIds -> must succeed cleanly!
      rawDb.exec('DROP TRIGGER fail_second_record;');
      const retryPush = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [
            { opId: 'op_tx_1', recordId: 'rec_ok_1', operation: 'upsert', baseRev: 0, record: makeNoteRecord('rec_ok_1', 'ws_personal', 'dev_owner_1') },
            { opId: 'op_tx_2', recordId: 'rec_fail_2', operation: 'upsert', baseRev: 0, record: makeNoteRecord('rec_fail_2', 'ws_personal', 'dev_owner_1') },
          ],
        }),
      });
      expect(retryPush.status).toBe(200);
      expect(syncDb.getRecordById('rec_ok_1')).toBeTruthy();
      expect(syncDb.getRecordById('rec_fail_2')).toBeTruthy();

      // Out-of-order replay in same batch: [newOp, alreadyAppliedOp] for same record MUST apply newOp!
      const outOfOrder = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [
            {
              opId: 'op_tx_1_update',
              recordId: 'rec_ok_1',
              operation: 'upsert',
              baseRev: 1,
              record: makeNoteRecord('rec_ok_1', 'ws_personal', 'dev_owner_1', { title: 'Updated Title', rev: 2 }),
            },
            {
              opId: 'op_tx_1',
              recordId: 'rec_ok_1',
              operation: 'upsert',
              baseRev: 0,
              record: makeNoteRecord('rec_ok_1', 'ws_personal', 'dev_owner_1', { title: 'Stale Replayed Op', rev: 1 }),
            },
          ],
        }),
      });
      expect(outOfOrder.status).toBe(200);
      expect(syncDb.getRecordById('rec_ok_1')?.title).toBe('Updated Title');
    });

    it('rolls back transactional share revocation cleanly on failure and preserves all state across server restart', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-restart-p15-'));
      cleanups.push(async () => fs.rmSync(dir, { recursive: true, force: true }));

      const srv1 = await startFixture({ dataDir: dir });
      const { owner, sarah } = await setupOwnerAndMembers(srv1.base, srv1.setupCode);

      const rec = makeNoteRecord('rec_persist_1', 'ws_personal', 'dev_owner_1', { title: 'Survives Restart' });
      expect(
        (
          await fetch(`${srv1.base}/api/sync/push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
            body: JSON.stringify({
              deviceId: 'dev_owner_1',
              operations: [{ opId: 'op_p1', recordId: 'rec_persist_1', operation: 'upsert', baseRev: 0, record: rec }],
            }),
          })
        ).status
      ).toBe(200);

      const shareJson = (await (
        await fetch(`${srv1.base}/api/shares`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
          body: JSON.stringify({ targetUserId: sarah.user.userId, resourceType: 'record', resourceId: 'rec_persist_1', permission: 'read' }),
        })
      ).json()) as { share: { shareId: string } };

      const seqBefore = srv1.syncDb.getCurrentSeq();
      srv1.syncDb.getRawDb().exec(`
        CREATE TRIGGER fail_tombstone
        BEFORE INSERT ON revocation_tombstones
        BEGIN
          SELECT RAISE(ABORT, 'injected_revoke_failure');
        END;
      `);

      const failRev = await fetch(`${srv1.base}/api/shares/${shareJson.share.shareId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${owner.token}` },
      });
      expect(failRev.status).toBe(500);
      expect(srv1.syncDb.getCurrentSeq()).toBe(seqBefore);
      expect(srv1.authStore.getShareById(shareJson.share.shareId)?.revokedAt).toBeNull();

      srv1.syncDb.getRawDb().exec('DROP TRIGGER fail_tombstone;');
      const identityBefore = srv1.syncDb.getServerIdentity();
      await srv1.stop(true);

      // Restart server on the same data directory and confirm complete persistence
      const srv2 = await startFixture({ dataDir: dir });
      expect(srv2.syncDb.getServerIdentity()).toEqual(identityBefore);
      expect(srv2.syncDb.getRecordById('rec_persist_1')?.title).toBe('Survives Restart');
      const sarahPull = (await (
        await fetch(`${srv2.base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${sarah.token}` } })
      ).json()) as { records: Array<{ id: string }> };
      expect(sarahPull.records.map((r) => r.id)).toEqual(['rec_persist_1']);
    });

    it('preserves attachments across record soft-delete and restore, enforces 503 storage unavailability without advancing seq, and serializes concurrent single-use invitation redemptions', async () => {
      const { base, dir, syncDb, authStore, setupCode } = await startFixture();
      const { owner, sarah } = await setupOwnerAndMembers(base, setupCode);

      // 1. Attachment lifecycle across record deletion & restoration
      const bytes = Buffer.from('attachment-survives-trash-and-restore-bytes');
      const hash = sha256(bytes);
      expect(
        (
          await fetch(`${base}/api/blobs/${hash}`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/octet-stream' },
            body: bytes,
          })
        ).status
      ).toBe(200);

      const noteWithBlob = makeNoteRecord('rec_blob_life', 'ws_personal', 'dev_owner_1', {
        payload: { content: 'See attachment', attachmentBlobIds: [hash] },
      });
      expect(
        (
          await fetch(`${base}/api/sync/push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
            body: JSON.stringify({
              deviceId: 'dev_owner_1',
              operations: [{ opId: 'op_bl_1', recordId: 'rec_blob_life', operation: 'upsert', baseRev: 0, record: noteWithBlob }],
            }),
          })
        ).status
      ).toBe(200);

      expect(
        (
          await fetch(`${base}/api/shares`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
            body: JSON.stringify({ targetUserId: sarah.user.userId, resourceType: 'record', resourceId: 'rec_blob_life', permission: 'read' }),
          })
        ).status
      ).toBe(200);
      // Sarah can read the attachment via the active shared note
      expect((await fetch(`${base}/api/blobs/${hash}`, { headers: { Authorization: `Bearer ${sarah.token}` } })).status).toBe(200);

      // Owner soft-deletes the note -> immutable blob stays intact for Owner, denied to Sarah while deleted
      expect(
        (
          await fetch(`${base}/api/sync/push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
            body: JSON.stringify({
              deviceId: 'dev_owner_1',
              operations: [
                {
                  opId: 'op_bl_del',
                  recordId: 'rec_blob_life',
                  operation: 'upsert',
                  baseRev: 1,
                  record: { ...noteWithBlob, deletedAt: new Date().toISOString(), rev: 2 },
                },
              ],
            }),
          })
        ).status
      ).toBe(200);
      expect((await fetch(`${base}/api/blobs/${hash}`, { headers: { Authorization: `Bearer ${owner.token}` } })).status).toBe(200);
      expect((await fetch(`${base}/api/blobs/${hash}`, { headers: { Authorization: `Bearer ${sarah.token}` } })).status).toBe(403);

      // Owner restores the note -> Sarah regains access and blob bytes are byte-for-byte intact
      expect(
        (
          await fetch(`${base}/api/sync/push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
            body: JSON.stringify({
              deviceId: 'dev_owner_1',
              operations: [
                {
                  opId: 'op_bl_restore',
                  recordId: 'rec_blob_life',
                  operation: 'upsert',
                  baseRev: 2,
                  record: { ...noteWithBlob, deletedAt: null, rev: 3 },
                },
              ],
            }),
          })
        ).status
      ).toBe(200);
      const sarahRestored = await fetch(`${base}/api/blobs/${hash}`, { headers: { Authorization: `Bearer ${sarah.token}` } });
      expect(sarahRestored.status).toBe(200);
      expect(Buffer.from(await sarahRestored.arrayBuffer()).equals(bytes)).toBe(true);

      // 2. Temporary storage unavailability returns 503 without advancing seq, and recovers cleanly
      const seqBeforeOutage = syncDb.getCurrentSeq();
      const blobsPath = path.join(dir, 'blobs');
      const hiddenPath = path.join(dir, 'blobs-hidden');
      fs.renameSync(blobsPath, hiddenPath);
      try {
        const pushDuringOutage = await fetch(`${base}/api/sync/push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
          body: JSON.stringify({
            deviceId: 'dev_owner_1',
            operations: [{ opId: 'op_outage_1', recordId: 'rec_outage_1', operation: 'upsert', baseRev: 0, record: makeNoteRecord('rec_outage_1', 'ws_personal', 'dev_owner_1') }],
          }),
        });
        expect(pushDuringOutage.status).toBe(503);
        expect(syncDb.getCurrentSeq()).toBe(seqBeforeOutage);
        expect(syncDb.getRecordById('rec_outage_1')).toBeNull();
      } finally {
        fs.renameSync(hiddenPath, blobsPath);
      }
      const pushAfterRecovery = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({
          deviceId: 'dev_owner_1',
          operations: [{ opId: 'op_outage_1', recordId: 'rec_outage_1', operation: 'upsert', baseRev: 0, record: makeNoteRecord('rec_outage_1', 'ws_personal', 'dev_owner_1') }],
        }),
      });
      expect(pushAfterRecovery.status).toBe(200);
      expect(syncDb.getRecordById('rec_outage_1')).toBeTruthy();

      // 3. Concurrent single-use family invitation redemption succeeds strictly once with zero orphan user rows
      const invRes = await fetch(`${base}/api/invitations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({ label: 'Single Use Invite', grantedShares: [] }),
      });
      const { code: inviteCode } = (await invRes.json()) as { code: string };
      const usersBefore = authStore.listUsers().length;
      const [r1, r2] = await Promise.all([
        fetch(`${base}/api/invitations/redeem`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: inviteCode, username: 'guest_one', displayName: 'Guest One', passphrase: 'GuestStrongPassword99!', deviceId: 'dev_g1' }),
        }),
        fetch(`${base}/api/invitations/redeem`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: inviteCode, username: 'guest_two', displayName: 'Guest Two', passphrase: 'GuestStrongPassword99!', deviceId: 'dev_g2' }),
        }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 400]);
      expect(authStore.listUsers().length).toBe(usersBefore + 1);
    });

    it('converges two live HTTP clients across offline chore completion deletion, recurring occurrence conflict, replay, and restart', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-multiclient-p15-'));
      cleanups.push(async () => fs.rmSync(dir, { recursive: true, force: true }));

      const srv1 = await startFixture({ dataDir: dir });
      const { owner } = await setupOwnerAndMembers(srv1.base, srv1.setupCode);
      const phoneAuth = (await (
        await fetch(`${srv1.base}/api/auth/signin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passphrase: 'OwnerStrongPassword99!', deviceId: 'dev_phone_sync', deviceLabel: 'Phone' }),
        })
      ).json()) as { token: string };

      const push = (token: string, deviceId: string, opId: string, record: LifeRecord, baseRev: number) =>
        fetch(`${srv1.base}/api/sync/push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            deviceId,
            operations: [{ opId, recordId: record.id, operation: 'upsert', baseRev, record }],
          }),
        });

      // Seed a chore completed on Dec 1 on Desktop and pulled to Phone
      const baseChorePayload: ChorePayload = {
        room: 'Kitchen',
        choreMode: 'after_completion',
        intervalDays: 7,
        difficulty: 2,
        checklist: [],
        linkedSupplies: [],
        nextDueDate: '2026-12-01',
        completions: [],
      };
      const done1 = planChoreCompletion(baseChorePayload, {
        choreId: 'chore_sync_1',
        entryId: 'cmp_live_1',
        completedDate: '2026-12-01',
        today: '2026-12-05',
        nowIso: '2026-12-01T10:00:00.000Z',
      });
      if (!done1.ok) throw new Error(done1.reason);

      const initialRecord: LifeRecord<ChorePayload> = {
        id: 'chore_sync_1',
        workspaceId: 'ws_personal',
        type: 'chore',
        title: 'Clean Counters',
        status: 'active',
        createdAt: '2026-12-01T08:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
        deletedAt: null,
        tags: [],
        links: [],
        rev: 1,
        deviceId: 'dev_owner_1',
        payload: done1.payload,
      };
      expect((await push(owner.token, 'dev_owner_1', 'op_chore_seed', initialRecord, 0)).status).toBe(200);

      // Both clients go offline:
      // Desktop edits chore title; Phone deletes cmp_live_1!
      const desktopEdited: LifeRecord<ChorePayload> = {
        ...initialRecord,
        title: 'Clean Kitchen Counters',
        updatedAt: '2026-12-02T12:00:00.000Z',
        rev: 2,
        deviceId: 'dev_owner_1',
      };
      const phoneRemovedPlan = planCompletionRemoval(initialRecord.payload, 'cmp_live_1', '2026-12-02T11:00:00.000Z');
      if (!phoneRemovedPlan.ok) throw new Error(phoneRemovedPlan.reason);
      const phoneDeleted: LifeRecord<ChorePayload> = {
        ...initialRecord,
        updatedAt: '2026-12-02T11:00:00.000Z',
        rev: 2,
        deviceId: 'dev_phone_sync',
        payload: phoneRemovedPlan.payload,
      };

      // Desktop pushes first (rev 2 accepted)
      expect((await push(owner.token, 'dev_owner_1', 'op_desk_edit', desktopEdited, 1)).status).toBe(200);
      // Phone pushes stale baseRev 1 -> server reports conflict with Desktop's rev 2
      const phoneConflictRes = await push(phoneAuth.token, 'dev_phone_sync', 'op_phone_del', phoneDeleted, 1);
      expect(phoneConflictRes.status).toBe(200);
      const phoneConflictJson = (await phoneConflictRes.json()) as { conflicts: Array<{ serverRecord: LifeRecord<ChorePayload> }> };
      expect(phoneConflictJson.conflicts).toHaveLength(1);

      // Phone resolves with mergeRecordsSafely and pushes merged rev 3
      const { merged, hasConflict } = mergeRecordsSafely(phoneDeleted, phoneConflictJson.conflicts[0].serverRecord);
      expect(hasConflict).toBe(false);
      expect((merged.payload as ChorePayload).completions).toHaveLength(0);
      expect((merged.payload as ChorePayload).nextDueDate).toBe('2026-12-01');
      expect(merged.title).toBe('Clean Kitchen Counters');

      const mergedPush = await push(phoneAuth.token, 'dev_phone_sync', 'op_phone_merged', { ...merged, deviceId: 'dev_phone_sync' }, 2);
      expect(mergedPush.status).toBe(200);
      const seqAfterMerge = srv1.syncDb.getCurrentSeq();

      // Replaying the exact same opId does not duplicate or advance seq
      const replayPush = await push(phoneAuth.token, 'dev_phone_sync', 'op_phone_merged', { ...merged, deviceId: 'dev_phone_sync' }, 2);
      expect(replayPush.status).toBe(200);
      expect(srv1.syncDb.getCurrentSeq()).toBe(seqAfterMerge);

      // Restart server and verify Desktop pulls the exact converged chore with deleted completion still absent
      await srv1.stop(true);
      const srv2 = await startFixture({ dataDir: dir });
      const deskPull = (await (
        await fetch(`${srv2.base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${owner.token}` } })
      ).json()) as { records: Array<LifeRecord<ChorePayload>> };
      const finalChore = deskPull.records.find((r) => r.id === 'chore_sync_1')!;
      expect(finalChore.title).toBe('Clean Kitchen Counters');
      expect(finalChore.payload.completions).toHaveLength(0);
      expect(finalChore.payload.lastCompletedDate).toBeNull();
      expect(finalChore.payload.nextDueDate).toBe('2026-12-01');
      expect(finalChore.payload.deletedCompletions?.some((d) => d.id === 'cmp_live_1')).toBe(true);
    });
  });
});
