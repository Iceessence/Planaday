import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { buildFixtureServer as buildDayplanaServer } from './helpers/serverFixture';
import { ServerAuthStore } from '../server/auth';
import { PLANADAY_RELEASE } from '../src/core/releaseInfo';

describe('Multi-User Family Accounts & Server-Enforced Privacy ACLs', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function startServer() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-family-sec-'));
    const srv = await buildDayplanaServer({ dataDir: tmpDir, requireAuth: true });
    await srv.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = srv.app.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;
    cleanups.push(async () => {
      await srv.app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
    return { base, srv, setupCode: srv.setupCode };
  }

  it('migrates existing device credentials and keeps removal effective after server rollback', () => {
    const db = new DatabaseSync(':memory:');
    try {
      const initial = new ServerAuthStore(db);
      const owner = initial.setupOwner(initial.issueInitialSetupCode()!, 'Owner', 'test owner passphrase', 'old-install');
      const session = initial.signInOwner('test owner passphrase', 'current-install');
      db.exec('ALTER TABLE auth_device_tokens DROP COLUMN removed_at; DROP TABLE auth_device_names');

      const migrated = new ServerAuthStore(db);
      expect(migrated.verifyBearerToken(owner.token)?.deviceId).toBe('old-install');
      expect(new ServerAuthStore(db).listDevices()).toHaveLength(2);
      expect(migrated.renameDevice(session.tokenId, session.tokenId, 'Main desktop')).toBe(true);
      expect(new ServerAuthStore(db).verifyBearerToken(session.token)?.label).toBe('Main desktop');
      expect(db.prepare('SELECT label FROM auth_device_tokens WHERE token_id = ?').get(session.tokenId)?.label).toBe('Paired Owner Device');
      expect(migrated.removeDeviceToken(owner.tokenId, session.tokenId)).toBe(true);
      expect(migrated.verifyBearerToken(owner.token)).toBeNull();
      expect(migrated.verifyBearerToken(session.token)?.deviceId).toBe('current-install');

      // The 5.0.0 server checks this original field and ignores the additive column.
      const oldSchemaRow = db.prepare('SELECT revoked_at FROM auth_device_tokens WHERE token_id = ?').get(owner.tokenId);
      expect(oldSchemaRow?.revoked_at).toBeTruthy();
      expect(db.prepare("SELECT detail FROM auth_audit_log WHERE event = 'device_removed'").get()?.detail).toBe(owner.tokenId);
      expect(new ServerAuthStore(db).listDevices().map(({ tokenId }) => tokenId)).toEqual([session.tokenId]);
    } finally { db.close(); }
  });

  it('lets owners rename and remove device entries without changing credentials or planner data', async () => {
    const { srv } = await startServer();
    const request = (url: string, token?: string, payload?: Record<string, unknown>) => srv.app.inject({
      method: payload ? 'POST' : 'GET', url, payload,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const fields = { passphrase: 'test owner passphrase', deviceId: 'same-install', deviceLabel: 'Desktop' };
    const old = (await request('/api/auth/setup', undefined, { ...fields, setupCode: srv.setupCode })).json();
    const revoked = (await request('/api/auth/signin', undefined, fields)).json();
    const owner = (await request('/api/auth/signin', undefined, fields)).json();
    const registration = await request('/api/users/register', owner.token, {
      username: 'member', displayName: 'Member', passphrase: 'test member passphrase',
    });
    expect(registration.statusCode).toBe(200);
    const member = (await request('/api/users/signin', undefined, {
      username: 'member', passphrase: 'test member passphrase', deviceId: fields.deviceId, deviceLabel: 'Member device',
    })).json();
    expect(member.token).toBeTruthy();
    const list = async () => (await request('/api/auth/devices', owner.token)).json();
    const remove = (tokenId: string, token = owner.token) => request('/api/auth/devices/remove', token, { tokenId });
    const rename = (tokenId: string, label: string, token = owner.token) => request('/api/auth/devices/rename', token, { tokenId, label });
    const now = new Date().toISOString();
    expect((await request('/api/health')).json().version).toBe(PLANADAY_RELEASE.version);
    const saved = await request('/api/sync/push', owner.token, { deviceId: fields.deviceId, operations: [{
      opId: 'create-note', recordId: 'device-cleanup-note', operation: 'upsert', baseRev: 0,
      record: { id: 'device-cleanup-note', type: 'note', workspaceId: 'ws_personal', title: 'Keep this note',
        status: 'active', createdAt: now, updatedAt: now, payload: {}, rev: 1, deviceId: fields.deviceId },
    }] });
    expect(saved.statusCode).toBe(200);
    const originalRecord = srv.syncDb.getRecordById('device-cleanup-note');
    expect(originalRecord?.title).toBe('Keep this note');
    await request('/api/auth/revoke', owner.token, { tokenId: revoked.tokenId });

    expect((await list()).canRemoveDevices).toBe(true);
    expect((await list()).canRenameDevices).toBe(true);
    expect((await rename(owner.tokenId, 'Wrong name', member.token)).statusCode).toBe(403);
    expect((await rename(owner.tokenId, ' ')).statusCode).toBe(400);
    expect((await rename(owner.tokenId, 'a'.repeat(81))).statusCode).toBe(400);
    expect((await rename(owner.tokenId, ' Office desktop ')).json()).toEqual({ ok: true });
    const future = (await request('/api/auth/signin', undefined, { ...fields, deviceLabel: 'Desktop from fresh sign-in' })).json();
    const named = (await list()).devices as Array<{ tokenId: string; label: string }>;
    for (const tokenId of [owner.tokenId, old.tokenId, revoked.tokenId, future.tokenId]) {
      expect(named.find((device) => device.tokenId === tokenId)?.label).toBe('Office desktop');
    }
    expect(named.find((device) => device.tokenId === member.tokenId)?.label).toBe('Member device');
    expect((await request('/api/auth/devices/remove', undefined, { tokenId: old.tokenId })).statusCode).toBe(401);
    expect((await remove(old.tokenId, member.token)).statusCode).toBe(403);
    expect((await remove(owner.tokenId)).statusCode).toBe(409);
    expect((await request('/api/auth/devices/remove', owner.token, {})).statusCode).toBe(400);
    expect((await remove(old.tokenId)).json()).toEqual({ ok: true });
    expect((await rename(old.tokenId, 'Wrong name')).statusCode).toBe(404);
    expect((await remove(old.tokenId)).statusCode).toBe(404);
    expect((await remove(revoked.tokenId)).json()).toEqual({ ok: true });

    const { devices } = await list();
    expect(devices.map(({ tokenId }: { tokenId: string }) => tokenId).sort()).toEqual([owner.tokenId, member.tokenId, future.tokenId].sort());
    expect((await request('/api/auth/status', old.token)).json().authenticated).toBe(false);
    expect((await request('/api/auth/status', owner.token)).json().principal.tokenId).toBe(owner.tokenId);
    expect(srv.syncDb.getRecordById('device-cleanup-note')).toEqual(originalRecord);
  });

  it('allows only one device to claim an automation occurrence and keeps the claim account-scoped', async () => {
    const { srv } = await startServer();
    const post = (url: string, payload: Record<string, unknown>, token?: string) => srv.app.inject({
      method: 'POST', url, payload,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const owner = (await post('/api/auth/setup', { setupCode: srv.setupCode, passphrase: 'test owner passphrase', deviceId: 'owner-a' })).json();
    const second = (await post('/api/auth/signin', { passphrase: 'test owner passphrase', deviceId: 'owner-b' })).json();
    await post('/api/users/register', {
      username: 'member', displayName: 'Member', passphrase: 'test member passphrase',
    }, owner.token);
    const member = (await post('/api/users/signin', { username: 'member', passphrase: 'test member passphrase' })).json();
    const now = new Date().toISOString();
    const ruleId = 'rule-test-claim';
    const push = await post('/api/sync/push', { deviceId: 'owner-a', operations: [{
      opId: 'create-automation', recordId: ruleId, operation: 'upsert', baseRev: 0,
      record: { id: ruleId, workspaceId: 'ws_personal', ownerProfileId: 'member-a',
        type: 'automation_rule', title: 'Test Scheduled Rule', status: 'active',
        payload: { enabled: true, trigger: 'scheduled_time', action: 'send_notification' },
        rev: 1, deviceId: 'owner-a', createdAt: now, updatedAt: now },
    }] }, owner.token);
    expect(push.statusCode).toBe(200);
    const body = { ruleId, workspaceId: 'ws_personal', profileId: 'member-a', eventKey: '2026-11-29T08:00' };
    const claim = (token: string, payload = body) => post('/api/automations/claim', payload, token);
    expect((await claim(member.token)).statusCode).toBe(404);
    expect((await claim(owner.token, { ...body, profileId: 'member-b' })).statusCode).toBe(404);
    const results = await Promise.all([claim(owner.token), claim(second.token)]);
    expect(results.map(response => response.json().claimed).sort()).toEqual([false, true]);
    expect((await claim(owner.token)).json().claimed).toBe(false);
    expect((await claim(owner.token, { ...body, eventKey: '2026-11-30T08:00' })).json().claimed).toBe(true);
  });

  it('strictly isolates private records between owner and spouse, enforces read vs edit shares, revokes with tombstones, and enforces blob ACLs', async () => {
    const { base, setupCode } = await startServer();
    const now = new Date().toISOString();

    // 1. Setup Owner account
    const setupRes = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setupCode, ownerName: 'Peter', passphrase: 'OwnerStrongPassword99!', deviceId: 'dev_owner', deviceLabel: 'Owner PC' }),
    });
    expect(setupRes.status).toBe(200);
    const ownerAuth = (await setupRes.json()) as { token: string; userId: string };

    // Verify /api/auth/status reports ownerEntitlement: true for owner
    const statusRes = await fetch(`${base}/api/auth/status`, {
      headers: { Authorization: `Bearer ${ownerAuth.token}` },
    });
    const statusJson = (await statusRes.json()) as { ownerEntitlement: boolean };
    expect(statusJson.ownerEntitlement).toBe(true);

    // 2. Owner pushes private note, private lab sample, private diary, and a family calendar event
    const ownerPush = await fetch(`${base}/api/sync/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerAuth.token}` },
      body: JSON.stringify({
        deviceId: 'dev_owner',
        operations: [
          {
            opId: 'op_priv_note',
            recordId: 'rec_priv_note',
            operation: 'upsert',
            baseRev: 0,
            record: { id: 'rec_priv_note', workspaceId: 'ws_personal', type: 'note', title: 'Private Thoughts', status: 'active', createdAt: now, updatedAt: now, deletedAt: null, tags: [], payload: { content: 'Top secret' }, rev: 1, deviceId: 'dev_owner' },
          },
          {
            opId: 'op_priv_lab',
            recordId: 'rec_priv_lab',
            operation: 'upsert',
            baseRev: 0,
            record: { id: 'rec_priv_lab', workspaceId: 'ws_lab', type: 'lab_sample', title: 'Lab Batch #42', status: 'active', createdAt: now, updatedAt: now, deletedAt: null, tags: [], payload: {}, rev: 1, deviceId: 'dev_owner' },
          },
          {
            opId: 'op_fam_ev',
            recordId: 'rec_fam_ev',
            operation: 'upsert',
            baseRev: 0,
            record: { id: 'rec_fam_ev', workspaceId: 'ws_personal', type: 'event', title: 'Family Dinner', status: 'active', sharedWithAll: true, createdAt: now, updatedAt: now, deletedAt: null, tags: [], payload: { calendarId: 'cal_family', startDate: '2026-12-01' }, rev: 1, deviceId: 'dev_owner' },
          },
        ],
      }),
    });
    expect(ownerPush.status).toBe(200);

    // 3. Owner uploads a private blob attachment
    const blobBytes = Buffer.from('private-lab-pdf-bytes');
    const blobHash = crypto.createHash('sha256').update(blobBytes).digest('hex');
    const putBlob = await fetch(`${base}/api/blobs/${blobHash}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${ownerAuth.token}`,
        'Content-Type': 'application/octet-stream',
        'x-workspace-id': 'ws_lab',
      },
      body: blobBytes,
    });
    expect(putBlob.status).toBe(200);

    // 4. Owner creates a family invitation sharing ONLY the Family Calendar (Read-Only initially)
    const invRes = await fetch(`${base}/api/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerAuth.token}` },
      body: JSON.stringify({
        label: 'Wife',
        grantedShares: [{ resourceType: 'calendar', resourceId: 'cal_family', permission: 'read', label: 'Family Calendar' }],
      }),
    });
    expect(invRes.status).toBe(200);
    const invJson = (await invRes.json()) as { code: string };

    // 5. Wife redeems invitation -> gets her own private user account & private workspace
    const redeemRes = await fetch(`${base}/api/invitations/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: invJson.code,
        username: 'sarah',
        displayName: 'Sarah',
        passphrase: 'SarahPrivatePassword88!',
        deviceId: 'dev_sarah',
      }),
    });
    expect(redeemRes.status).toBe(200);
    const sarahAuth = (await redeemRes.json()) as {
      token: string;
      user: { userId: string; privateWorkspaceId: string };
      grantedShares: Array<{ shareId: string }>;
    };
    const calShareId = sarahAuth.grantedShares[0].shareId;

    // 6. CRITICAL PRIVACY TEST: Wife pulls records (even attempting header spoofing!) -> MUST see ONLY Family Dinner!
    const sarahPullRes = await fetch(`${base}/api/sync/pull?since=0`, {
      headers: {
        Authorization: `Bearer ${sarahAuth.token}`,
        'x-planaday-profile-id': 'all',
      },
    });
    expect(sarahPullRes.status).toBe(200);
    const sarahPull = (await sarahPullRes.json()) as { records: Array<{ id: string; sharePermission?: string }> };
    expect(sarahPull.records.map((r) => r.id)).toEqual(['rec_fam_ev']);
    expect(sarahPull.records[0].sharePermission).toBe('read');

    // 7. BLOB ACL TEST: Wife MUST get 403 trying to download Owner's private blob!
    const sarahBlobRes = await fetch(`${base}/api/blobs/${blobHash}`, {
      headers: { Authorization: `Bearer ${sarahAuth.token}` },
    });
    expect(sarahBlobRes.status).toBe(403);

    // 8. READ-ONLY ENFORCEMENT: Wife CANNOT edit a read-only shared event (403 SHARE_READ_ONLY)!
    const readOnlyEdit = await fetch(`${base}/api/sync/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarahAuth.token}` },
      body: JSON.stringify({
        deviceId: 'dev_sarah',
        operations: [
          {
            opId: 'op_ro_fail',
            recordId: 'rec_fam_ev',
            operation: 'upsert',
            baseRev: 1,
            record: { id: 'rec_fam_ev', workspaceId: 'ws_personal', type: 'event', title: 'Hijacked', status: 'active', createdAt: now, updatedAt: now, deletedAt: null, tags: [], payload: { calendarId: 'cal_family' }, rev: 2, deviceId: 'dev_sarah' },
          },
        ],
      }),
    });
    expect(readOnlyEdit.status).toBe(403);

    // 9. SYMMETRIC PRIVACY: Wife creates her own private diary -> Owner MUST NOT see Wife's private diary!
    const sarahPrivPush = await fetch(`${base}/api/sync/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarahAuth.token}` },
      body: JSON.stringify({
        deviceId: 'dev_sarah',
        operations: [
          {
            opId: 'op_sarah_diary',
            recordId: 'rec_sarah_diary',
            operation: 'upsert',
            baseRev: 0,
            record: { id: 'rec_sarah_diary', workspaceId: sarahAuth.user.privateWorkspaceId, type: 'diary', title: 'Sarah Private Diary', status: 'active', createdAt: now, updatedAt: now, deletedAt: null, tags: [], payload: { date: '2026-12-01' }, rev: 1, deviceId: 'dev_sarah' },
          },
        ],
      }),
    });
    expect(sarahPrivPush.status).toBe(200);

    const ownerPull = (await (
      await fetch(`${base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${ownerAuth.token}` } })
    ).json()) as { records: Array<{ id: string }> };
    expect(ownerPull.records.map((r) => r.id)).not.toContain('rec_sarah_diary');

    // 10. UPGRADE SHARE TO EDIT -> Wife can edit Family Dinner & activity history logs it!
    const upgradeShare = await fetch(`${base}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerAuth.token}` },
      body: JSON.stringify({
        targetUserId: sarahAuth.user.userId,
        resourceType: 'calendar',
        resourceId: 'cal_family',
        permission: 'edit',
        label: 'Family Calendar',
      }),
    });
    expect(upgradeShare.status).toBe(200);

    const editOk = await fetch(`${base}/api/sync/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sarahAuth.token}` },
      body: JSON.stringify({
        deviceId: 'dev_sarah',
        operations: [
          {
            opId: 'op_edit_ok',
            recordId: 'rec_fam_ev',
            operation: 'upsert',
            baseRev: 1,
            record: { id: 'rec_fam_ev', workspaceId: 'ws_personal', type: 'event', title: 'Family Dinner @ 6:30', status: 'active', sharedWithAll: true, createdAt: now, updatedAt: now, deletedAt: null, tags: [], payload: { calendarId: 'cal_family' }, rev: 2, deviceId: 'dev_sarah' },
          },
        ],
      }),
    });
    expect(editOk.status).toBe(200);

    const actRes = (await (
      await fetch(`${base}/api/shares/activity`, { headers: { Authorization: `Bearer ${ownerAuth.token}` } })
    ).json()) as { activity: Array<{ action: string }> };
    expect(actRes.activity.some((a) => a.action === 'shared_record_edited')).toBe(true);

    // 11. REVOKE SHARE -> Wife receives revocation tombstone & loses access on pull!
    const revRes = await fetch(`${base}/api/shares/${calShareId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ownerAuth.token}` },
    });
    expect(revRes.status).toBe(200);

    const afterRevPull = (await (
      await fetch(`${base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${sarahAuth.token}` } })
    ).json()) as { records: Array<{ id: string }>; revokedRecordIds: string[] };
    expect(afterRevPull.records.map((r) => r.id)).toEqual(['rec_sarah_diary']);
    expect(afterRevPull.revokedRecordIds).toContain('rec_fam_ev');

    // 12. EMPTY allowedWorkspaces: [] MUST BLOCK ACCESS (audit bug fixed!)
    const emptyCodeRes = await fetch(`${base}/api/auth/pair-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerAuth.token}` },
      body: JSON.stringify({ label: 'Zero Access Token', role: 'member', allowedWorkspaces: [] }),
    });
    const { code: emptyCode } = (await emptyCodeRes.json()) as { code: string };
    const { token: emptyToken } = (await (
      await fetch(`${base}/api/auth/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: emptyCode, deviceId: 'dev_zero' }),
      })
    ).json()) as { token: string };

    const zeroPull = (await (
      await fetch(`${base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${emptyToken}` } })
    ).json()) as { records: unknown[] };
    expect(zeroPull.records).toHaveLength(0);

    const zeroPush = await fetch(`${base}/api/sync/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${emptyToken}` },
      body: JSON.stringify({
        deviceId: 'dev_zero',
        operations: [
          {
            opId: 'op_zero_fail',
            recordId: 'rec_zero_fail',
            operation: 'upsert',
            baseRev: 0,
            record: { id: 'rec_zero_fail', workspaceId: 'ws_personal', type: 'note', title: 'Blocked', status: 'active', createdAt: now, updatedAt: now, deletedAt: null, tags: [], payload: {}, rev: 1, deviceId: 'dev_zero' },
          },
        ],
      }),
    });
    expect(zeroPush.status).toBe(403);
  });
});
