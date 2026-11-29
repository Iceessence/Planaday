import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDayplanaServer } from '../server/index';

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
    return { base, srv };
  }

  it('allows only one device to claim an automation occurrence and keeps the claim account-scoped', async () => {
    const { srv } = await startServer();
    const post = (url: string, payload: Record<string, unknown>, token?: string) => srv.app.inject({
      method: 'POST', url, payload,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const owner = (await post('/api/auth/setup', { passphrase: 'test owner passphrase', deviceId: 'owner-a' })).json();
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
    const { base } = await startServer();
    const now = new Date().toISOString();

    // 1. Setup Owner account
    const setupRes = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerName: 'Peter', passphrase: 'OwnerStrongPassword99!', deviceId: 'dev_owner', deviceLabel: 'Owner PC' }),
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
