// @vitest-environment jsdom
// Prompt 2.3 (B1): Recovery-draft privacy correction across canonical, legacy label-prefixed,
// and legacy scope-prefixed keys, including offline revocation and live mounted editor non-resurrection.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, getOrInitSettings } from '../src/core/db';
import {
  draftBelongsToRevokedRecords,
  LEGACY_RECORD_PREFIXES,
  notifyRevokedRecords,
  parseDraftKey,
  purgeRevokedDraftsFromDb,
} from '../src/core/draftKeys';
import { canonicalDailyJournalId, canonicalPeriodReflectionId } from '../src/core/dailyNotes';
import { resetSyncEndpointVerificationForTests, runSyncCycle, stopSyncDaemon } from '../src/core/sync';
import { endpointProofTokenHash, expectedEndpointProof } from '../src/core/syncEndpointProof';
import { resetCredentialStoreForTests } from '../src/core/credentialStore';
import { seedProtectedSettings } from './credentialFixtures';
import { useBufferedText } from '../src/components/Common/SafeTextEditor';
import type { LifeRecord } from '../src/core/types';

function makeRecord(overrides: Partial<LifeRecord> & { id: string; type: LifeRecord['type'] }): LifeRecord {
  const now = '2026-12-06T12:00:00.000Z';
  return {
    title: overrides.title ?? overrides.id,
    workspaceId: overrides.workspaceId ?? 'ws_shared',
    ownerProfileId: overrides.ownerProfileId ?? null,
    status: 'active',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    tags: [],
    links: [],
    rev: 1,
    deviceId: 'dev_remote',
    payload: overrides.payload ?? {},
    ...overrides,
  } as LifeRecord;
}

function makeDraft(key: string, recordId: string, field = 'body', content = 'secret draft text') {
  return {
    key,
    recordId,
    field,
    titleHint: 'Secret',
    content,
    updatedAt: '2026-12-06T12:01:00.000Z',
    reason: 'interrupted' as const,
  };
}

function mockSyncFetch(revokedRecordIds: string[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.includes('/api/health')) {
      return json({
        ok: true,
        app: 'planaday',
        status: 'ok',
        serverId: 'srv_privacy_test',
        endpointProof: 1,
        syncProtocolVersion: 2,
        syncEpoch: 1,
        version: '5.1.4',
      });
    }
    if (url.includes('/api/auth/endpoint-proof')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { nonce?: string };
      const proof = expectedEndpointProof(endpointProofTokenHash('tok_member'), 'srv_privacy_test', body.nonce ?? '');
      return json({ ok: true, serverId: 'srv_privacy_test', proof });
    }
    if (url.includes('/api/auth/status')) {
      return json({
        serverId: 'srv_privacy_test',
        principal: {
          userId: 'usr_member',
          username: 'member',
          displayName: 'Member',
          role: 'member',
          privateWorkspaceId: 'ws_member',
        },
      });
    }
    if (url.includes('/api/sync/push')) {
      return json({ ok: true, acceptedOpIds: [], conflicts: [], seq: 5, serverId: 'srv_privacy_test', syncEpoch: 1 });
    }
    if (url.includes('/api/sync/pull')) {
      return json({
        ok: true,
        serverId: 'srv_privacy_test',
        syncEpoch: 1,
        seq: 6,
        records: [],
        revokedRecordIds,
      });
    }
    if (url.includes('/api/music/')) {
      return json({ ok: true, libraries: [], ratings: [], listens: [] });
    }
    return json({ ok: true });
  }) as typeof fetch;
}

describe('Prompt 2.3 — Recovery-draft privacy correction', () => {
  beforeEach(async () => {
    stopSyncDaemon();
    resetSyncEndpointVerificationForTests();
    await Promise.all(db.tables.map((t) => t.clear()));
    resetCredentialStoreForTests();
  });

  afterEach(async () => {
    stopSyncDaemon();
    vi.useRealTimers();
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('parses canonical, all 9 legacy label-prefixed, scope-prefixed, and non-record draft keys accurately', () => {
    expect(parseDraftKey('rec-1:body')).toMatchObject({ isNonRecord: false, recordId: 'rec-1', field: 'body' });
    expect(parseDraftKey('rec-1')).toMatchObject({ isNonRecord: false, recordId: 'rec-1', field: 'body' });
    expect(parseDraftKey('settings:syncUrl')).toMatchObject({ isNonRecord: true, recordId: '' });
    expect(parseDraftKey('none:body')).toMatchObject({ isNonRecord: true, recordId: '' });

    for (const prefix of LEGACY_RECORD_PREFIXES) {
      const parsed = parseDraftKey(`${prefix}:rec-42`);
      expect(parsed.isNonRecord).toBe(false);
      expect(parsed.recordId).toBe('rec-42');
      expect(parsed.legacyPrefix).toBe(prefix);
    }
    expect(parseDraftKey('slide-notes:deck-9:slide-3')).toMatchObject({
      isNonRecord: false,
      recordId: 'deck-9',
      field: 'slide-notes:slide-3',
      legacyPrefix: 'slide-notes',
    });
    expect(parseDraftKey('digipg:ws_shared:all:page-7:body')).toMatchObject({
      isNonRecord: false,
      recordId: 'page-7',
      legacyPrefix: 'digipg',
      scopeWorkspaceId: 'ws_shared',
      scopeProfileId: 'all',
    });
    expect(parseDraftKey('diary:ws_shared:prof_a:2026-12-06:narrative')).toMatchObject({
      isNonRecord: false,
      recordId: '',
      legacyPrefix: 'diary',
      scopeWorkspaceId: 'ws_shared',
      scopeProfileId: 'prof_a',
      scopeDateOrPeriod: '2026-12-06',
    });
  });

  it('never matches settings:*, none:*, or prefix-colliding record IDs (rec-10 vs rec-1)', () => {
    const revoked = new Set(['rec-1']);
    expect(draftBelongsToRevokedRecords({ key: 'rec-1:body', recordId: 'rec-1' }, revoked)).toBe(true);
    expect(draftBelongsToRevokedRecords({ key: 'gdd:rec-1', recordId: 'gdd' }, revoked)).toBe(true);
    expect(draftBelongsToRevokedRecords({ key: 'rec-10:body', recordId: 'rec-10' }, revoked)).toBe(false);
    expect(draftBelongsToRevokedRecords({ key: 'gdd:rec-10', recordId: 'gdd' }, revoked)).toBe(false);
    expect(draftBelongsToRevokedRecords({ key: 'settings:rec-1', recordId: 'settings' }, revoked)).toBe(false);
    expect(draftBelongsToRevokedRecords({ key: 'none:rec-1', recordId: 'none' }, revoked)).toBe(false);
  });

  it('purges canonical, all 9 legacy label-prefixed, and all 6 scope-prefixed drafts while preserving unrelated & owned drafts during sync revocation', async () => {
    const settings = await getOrInitSettings();
    await seedProtectedSettings({
      ...settings,
      deviceId: 'dev_member',
      onboardingCompleted: true,
      operatingMode: 'docker-sync',
      syncServerUrl: 'http://127.0.0.1:49999',
      syncFallbackUrl: '',
      syncAuthToken: 'tok_member',
      signedInUserId: 'usr_member',
      signedInServerId: 'srv_privacy_test',
      lastSyncServerId: 'srv_privacy_test',
      lastSyncSeq: 4,
      activeWorkspaceId: 'ws_shared',
      workspaces: [
        { id: 'ws_shared', name: 'Shared', emoji: '🏠', color: '#4f7a65' },
        { id: 'ws_private', name: 'Private', emoji: '🔒', color: '#2b59c3' },
      ],
    });

    const sharedNote = makeRecord({ id: 'rec-1', type: 'note', sharePermission: 'edit' });
    const sharedChap = makeRecord({ id: 'rec-chap', type: 'note', sharePermission: 'edit' });
    const sharedGame = makeRecord({ id: 'rec-gdd', type: 'note', sharePermission: 'edit' });
    const sharedProj = makeRecord({ id: 'rec-proj', type: 'project', sharePermission: 'edit' });
    const sharedLabRes = makeRecord({ id: 'rec-lres', type: 'note', sharePermission: 'edit' });
    const sharedLabEmail = makeRecord({ id: 'rec-lemail', type: 'note', sharePermission: 'edit' });
    const sharedLabMt = makeRecord({ id: 'rec-lmt', type: 'note', sharePermission: 'edit' });
    const sharedSpace = makeRecord({ id: 'rec-space', type: 'note', sharePermission: 'edit' });
    const sharedThought = makeRecord({ id: 'rec-thought', type: 'thought', sharePermission: 'edit' });
    const sharedDeck = makeRecord({ id: 'rec-deck', type: 'note', sharePermission: 'read' });
    const sharedBook = makeRecord({
      id: 'rec-book',
      type: 'planner_book',
      sharePermission: 'edit',
      payload: { pages: [{ id: 'pg-9', title: 'Secret Page' }] },
    });
    const sharedDiary = makeRecord({
      id: 'rec-diary',
      type: 'diary',
      sharePermission: 'edit',
      payload: { date: '2026-12-06', summary: 'private' },
    });
    const sharedReflection = makeRecord({
      id: 'rec-refl',
      type: 'period_reflection',
      sharePermission: 'edit',
      payload: { periodKey: 'week:2026-W49' },
    });

    // Unrelated records & locally owned record that MUST survive
    const keptCollision = makeRecord({ id: 'rec-10', type: 'note', sharePermission: 'edit' });
    const locallyOwned = makeRecord({ id: 'rec-owned', type: 'note', workspaceId: 'ws_private' });

    await db.records.bulkPut([
      sharedNote, sharedChap, sharedGame, sharedProj, sharedLabRes, sharedLabEmail, sharedLabMt,
      sharedSpace, sharedThought, sharedDeck, sharedBook, sharedDiary, sharedReflection,
      keptCollision, locallyOwned,
    ]);

    const orphanJournalId = canonicalDailyJournalId('ws_shared', null, '2026-12-05');
    const orphanReflId = canonicalPeriodReflectionId('ws_shared', null, 'month:2026-12');

    // Seed drafts using the pre-2.3 legacy recordId shape (first segment) AND canonical shape
    await db.drafts.bulkPut([
      // Should be PURGED:
      makeDraft('rec-1:body', 'rec-1', 'body'),
      makeDraft('rec-1:title', 'rec-1', 'title'),
      makeDraft('book-chap:rec-chap', 'book-chap', 'rec-chap'),
      makeDraft('gdd:rec-gdd', 'gdd', 'rec-gdd'),
      makeDraft('project-title:rec-proj', 'project-title', 'rec-proj'),
      makeDraft('project-desc:rec-proj', 'project-desc', 'rec-proj'),
      makeDraft('lab_res:rec-lres', 'lab_res', 'rec-lres'),
      makeDraft('lab_email:rec-lemail', 'lab_email', 'rec-lemail'),
      makeDraft('lab_mt:rec-lmt', 'lab_mt', 'rec-lmt'),
      makeDraft('space-notes:rec-space', 'space-notes', 'rec-space'),
      makeDraft('thought:rec-thought', 'thought', 'rec-thought'),
      makeDraft('slide-notes:rec-deck:slide-1', 'slide-notes', 'rec-deck:slide-1'),
      makeDraft('digibook:ws_shared:all:subtitle', 'digibook', 'ws_shared:all:subtitle'),
      makeDraft('digipg:ws_shared:all:pg-9:body', 'digipg', 'ws_shared:all:pg-9:body'),
      makeDraft('diary:ws_shared:all:2026-12-06:narrative', 'diary', 'ws_shared:all:2026-12-06:narrative'),
      makeDraft('today:ws_shared:all:2026-12-06:dailyNotes', 'today', 'ws_shared:all:2026-12-06:dailyNotes'),
      makeDraft('priorities:ws_shared:all:week:2026-W49', 'priorities', 'ws_shared:all:week:2026-W49'),
      makeDraft('reflection:ws_shared:all:week:2026-W49', 'reflection', 'ws_shared:all:week:2026-W49'),
      // Orphaned revoked IDs (record already absent from db.records):
      makeDraft('gdd:rec-orphan', 'gdd', 'rec-orphan'),
      makeDraft('today:ws_shared:all:2026-12-05:dailyNotes', 'today', 'ws_shared:all:2026-12-05:dailyNotes'),
      makeDraft('reflection:ws_shared:all:month:2026-12', 'reflection', 'ws_shared:all:month:2026-12'),

      // Must SURVIVE:
      makeDraft('rec-10:body', 'rec-10', 'body', 'keep rec-10'),
      makeDraft('gdd:rec-10', 'gdd', 'rec-10', 'keep legacy rec-10'),
      makeDraft('rec-owned:body', 'rec-owned', 'body', 'keep owned'),
      makeDraft('settings:theme', 'settings', 'theme', 'keep settings'),
      makeDraft('diary:ws_private:all:2026-12-06:narrative', 'diary', 'narrative', 'keep private workspace diary'),
      makeDraft('diary:ws_shared:all:2026-12-07:narrative', 'diary', 'narrative', 'keep different date'),
    ]);

    const revokedIds = [
      'rec-1', 'rec-chap', 'rec-gdd', 'rec-proj', 'rec-lres', 'rec-lemail', 'rec-lmt',
      'rec-space', 'rec-thought', 'rec-deck', 'rec-book', 'rec-diary', 'rec-refl',
      'rec-orphan', orphanJournalId, orphanReflId,
      // Even if server sends an ID matching a locally owned non-shared record, local ownership is protected!
      'rec-owned',
    ];

    const syncResult = await runSyncCycle(mockSyncFetch(revokedIds), { manual: true });
    expect(syncResult.status, syncResult.errorMessage ?? JSON.stringify(syncResult)).toBe('synced');

    const remainingDraftKeys = (await db.drafts.toArray()).map((d) => d.key).sort();
    expect(remainingDraftKeys).toEqual([
      'diary:ws_private:all:2026-12-06:narrative',
      'diary:ws_shared:all:2026-12-07:narrative',
      'gdd:rec-10',
      'rec-10:body',
      'rec-owned:body',
      'settings:theme',
    ]);

    // Shared records were evicted; collision record and locally owned record survived
    expect(await db.records.get('rec-1')).toBeUndefined();
    expect(await db.records.get('rec-gdd')).toBeUndefined();
    expect(await db.records.get('rec-10')).toBeDefined();
    expect(await db.records.get('rec-owned')).toBeDefined();
  });

  it('prevents an active mounted useBufferedText editor from resurrecting a revoked draft on blur, change, switch, or unmount', async () => {
    const onCommit = vi.fn();
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    function Harness({ recordKey }: { recordKey: string }) {
      const buf = useBufferedText({
        recordKey,
        externalValue: 'Initial shared content',
        debounceMs: 450,
        titleHint: 'Shared GDD',
        onCommit,
      });
      return (
        <textarea
          aria-label="editor"
          value={buf.value}
          onChange={(e) => buf.handleChange(e.target.value)}
          onBlur={buf.handleBlur}
        />
      );
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    try {
      await act(async () => {
        root.render(<Harness recordKey="gdd:rec-live" />);
      });
      const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
      expect(textarea).toBeTruthy();

      const setTextarea = (val: string) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        setter?.call(textarea, val);
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        textarea.dispatchEvent(new Event('change', { bubbles: true }));
      };

      // User types into the shared legacy-prefixed editor
      await act(async () => {
        setTextarea('Confidential edited text');
      });
      // Advance past draft persistence timer (220ms) before commit debounce (450ms) so db.drafts stores the normalized recordId
      await act(async () => {
        await wait(280);
      });

      const savedDraft = await db.drafts.get('gdd:rec-live');
      expect(savedDraft).toBeDefined();
      expect(savedDraft?.recordId).toBe('rec-live');
      expect(savedDraft?.field).toBe('gdd');

      // Background sync revokes rec-live
      await act(async () => {
        await purgeRevokedDraftsFromDb(['rec-live']);
        notifyRevokedRecords(['rec-live']);
      });
      expect(await db.drafts.get('gdd:rec-live')).toBeUndefined();

      // Subsequent keystroke, blur, record switch, debounce expiry, and unmount must NOT resurrect draft or commit!
      await act(async () => {
        setTextarea('Attempt after revocation');
        textarea.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
      });
      await act(async () => {
        root.render(<Harness recordKey="gdd:rec-other" />);
      });
      await act(async () => {
        await wait(520);
      });
      await act(async () => {
        root.unmount();
      });
      await act(async () => {
        await wait(250);
      });

      expect(onCommit).not.toHaveBeenCalled();
      expect(await db.drafts.get('gdd:rec-live')).toBeUndefined();
    } finally {
      host.remove();
    }
  });
});
