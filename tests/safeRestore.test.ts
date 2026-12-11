import { seedProtectedSettings } from './credentialFixtures';
// Prompt 1.6 (AUDIT-019 / S01.04): restore previews, validation, granular categories, merge rules, staged
// failure safety and undo. All credentials below are synthetic fixtures.
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportFullJsonBackup, exportFullZipBackup, importZipBackup } from '../src/core/backup';
import { createDefaultSettings, db, getOrInitSettings, sha256Hex, storeBlob, updateSettings } from '../src/core/db';
import { createRecord, updateRecord } from '../src/core/repository';
import {
  RestoreError,
  applyBackupRestore,
  getRestoreCheckpointSummary,
  prepareBackupRestore,
  previewBackup,
  restoreBackupFile,
  undoLastRestore,
} from '../src/core/restore';
import type { AppSettings, LifeRecord } from '../src/core/types';

const SECRET_TOKEN = 'fixture-secret-token-zz91';
const SECRET_AI = 'fixture-ai-key-zz92';
const SECRET_TOPIC = 'fixture-topic-zz93';

const current = (): AppSettings => ({
  ...createDefaultSettings(),
  deviceId: 'dev_this_phone',
  syncServerUrl: 'http://planner.local:3005',
  syncFallbackUrl: 'http://100.64.0.10:3005',
  syncFallbackEndpoints: [{ url: 'https://planner.tail.ts.net', enabled: true }],
  syncAuthToken: 'fixture-current-token',
  signedInServerId: 'srv_current',
  signedInUserId: 'usr_owner',
  lastSyncServerId: 'srv_current',
  lastSyncEpoch: 7,
  lastSyncSeq: 120,
  homeAssistantConfig: { ...createDefaultSettings().homeAssistantConfig!, localUrl: 'http://ha.local:8123', remoteUrl: '' },
  gpuConfig: { ...createDefaultSettings().gpuConfig!, enabled: true } as AppSettings['gpuConfig'],
  notificationPrefs: { ...createDefaultSettings().notificationPrefs, volume: 0.42 },
  themePresetId: 'current-theme',
  onboardingCompleted: true,
});

function rec(id: string, extra: Partial<LifeRecord> = {}): LifeRecord {
  return {
    id, workspaceId: 'ws_personal', type: 'task', title: `Task ${id}`, status: 'active', createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z', deletedAt: null, tags: [], links: [], payload: {}, rev: 1, deviceId: 'dev_old', ...extra,
  };
}

function backupJson(overrides: Record<string, unknown> = {}, settings: Partial<AppSettings> = {}): string {
  return JSON.stringify({
    format: 'dayplana-backup-v2',
    appVersion: '5.0.11',
    schemaVersion: 3,
    exportedAt: '2026-06-01T10:00:00.000Z',
    settings: {
      ...createDefaultSettings(),
      deviceId: 'dev_old_phone',
      syncServerUrl: 'http://old-server.local:3000',
      syncFallbackUrl: 'http://100.99.0.1:3000',
      syncAuthToken: SECRET_TOKEN,
      aiApiKey: SECRET_AI,
      ntfyPushUrl: `https://ntfy.example.test/${SECRET_TOPIC}`,
      signedInServerId: 'srv_current',
      signedInUserId: 'usr_owner',
      lastSyncServerId: 'srv_old',
      lastSyncSeq: 9999,
      homeAssistantConfig: { ...createDefaultSettings().homeAssistantConfig!, localUrl: 'http://old-ha.local:8123' },
      notificationPrefs: { ...createDefaultSettings().notificationPrefs, volume: 1 },
      themePresetId: 'backup-theme',
      ...settings,
    },
    records: [],
    revisions: [],
    timeLedger: [],
    blobsMeta: [],
    ...overrides,
  });
}

const asFile = (text: string | Uint8Array) => new Blob([typeof text === 'string' ? text : text.slice()]);

async function snapshotDb() {
  const [settings, records, outbox, blobs, revisions] = await Promise.all([
    db.settings.toArray(), db.records.toArray(), db.outbox.toArray(), db.blobs.toArray(), db.revisions.toArray(),
  ]);
  return JSON.stringify({ settings, records, outbox, blobs: blobs.map(b => b.hash), revisions });
}

describe('Safe restore (AUDIT-019)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('previews without writing anything, even on a device with no settings yet', async () => {
    const before = await snapshotDb();
    const preview = await previewBackup(asFile(backupJson({ records: [rec('rec_a'), rec('rec_b')] })));
    expect(await snapshotDb()).toBe(before);
    expect(await db.settings.get('app-settings')).toBeUndefined();
    expect(preview).toMatchObject({
      fileKind: 'json', appVersion: '5.0.11', schemaVersion: 3, createdAt: '2026-06-01T10:00:00.000Z',
      records: { total: 2, valid: 2, newOnThisDevice: 2, byType: { task: 2 } }, canRestore: true,
    });
    expect(preview.categories.find(c => c.id === 'connections')).toMatchObject({ defaultSelected: false, sensitive: true });
  });

  it('never shows secret values in the preview or the report', async () => {
    await seedProtectedSettings(current());
    const file = asFile(backupJson({ records: [rec('rec_a')] }));
    const preview = await previewBackup(file);
    const { report } = await restoreBackupFile(file);
    for (const text of [JSON.stringify(preview), JSON.stringify(report)]) {
      expect(text).not.toContain(SECRET_TOKEN);
      expect(text).not.toContain(SECRET_AI);
      expect(text).not.toContain(SECRET_TOPIC);
      expect(text).not.toContain('fixture-current-token');
    }
    expect(preview.credentials).toEqual({
      includedInBackup: true, willBeRestored: false,
      fieldsFound: expect.arrayContaining(['Sync sign-in token', 'AI API key', 'Push notification topic address']),
    });
    expect(preview.credentials.fieldsFound).toHaveLength(3);
  });

  it('preserves connections, integrations, notifications, sign-in and device identity by default', async () => {
    await seedProtectedSettings(current());
    const { report } = await restoreBackupFile(asFile(backupJson({ records: [rec('rec_a')] })));
    const after = await getOrInitSettings();
    const before = current();
    for (const key of ['deviceId', 'syncServerUrl', 'syncFallbackUrl', 'syncFallbackEndpoints', 'syncAuthToken', 'signedInServerId',
      'signedInUserId', 'lastSyncServerId', 'lastSyncEpoch', 'lastSyncSeq', 'homeAssistantConfig', 'gpuConfig'] as const) {
      expect(after[key]).toEqual(before[key]);
    }
    expect(after.notificationPrefs.volume).toBe(0.42);
    expect(after.aiApiKey).toBe('');
    expect(after.themePresetId).toBe('backup-theme');
    expect(after.restoredFromBackupAt).toBeTruthy();
    expect(report.categoriesRestored).toEqual(expect.arrayContaining(['records', 'appearance']));
    expect(report.categoriesRestored).not.toContain('connections');
    expect(report.connection).toMatch(/kept its sync addresses and sign-in/);
    expect(report.verified).toBe(true);
  });

  it('merges by revision: adds missing, updates older, keeps newer local records [contract:backup.restore.safe]', async () => {
    await seedProtectedSettings(current());
    await db.records.bulkPut([rec('rec_old', { title: 'Local old', rev: 1 }), rec('rec_new', { title: 'Local newer', rev: 5 })]);
    const file = asFile(backupJson({ records: [
      rec('rec_old', { title: 'Backup newer', rev: 3 }), rec('rec_new', { title: 'Backup older', rev: 2 }), rec('rec_missing'),
    ] }));
    const preview = await previewBackup(file);
    expect(preview.records).toMatchObject({ newOnThisDevice: 1, newerInBackup: 1, newerOnThisDevice: 1 });
    const { report } = await restoreBackupFile(file, { categories: ['records'] });
    expect(report.records).toMatchObject({ added: 1, updated: 1, keptNewerOnDevice: 1 });
    expect((await db.records.get('rec_old'))?.title).toBe('Backup newer');
    expect((await db.records.get('rec_new'))?.title).toBe('Local newer');
    expect(await db.records.get('rec_missing')).toBeTruthy();
  });

  it('offers skip and explicit replace modes; replace never deletes records missing from the backup', async () => {
    await seedProtectedSettings(current());
    await db.records.bulkPut([rec('rec_x', { title: 'Local', rev: 4 }), rec('rec_only_local')]);
    const file = asFile(backupJson({ records: [rec('rec_x', { title: 'Backup', rev: 2 })] }));
    await restoreBackupFile(file, { categories: ['records'], mode: 'skip-existing' });
    expect((await db.records.get('rec_x'))?.title).toBe('Local');
    const { report } = await restoreBackupFile(file, { categories: ['records'], mode: 'replace' });
    expect(report.records.replaced).toBe(1);
    expect(await db.records.get('rec_x')).toMatchObject({ title: 'Backup', rev: 5 });
    expect(await db.records.get('rec_only_local')).toBeTruthy();
  });

  it('keeps manually approved addresses even when a restored address claims the same public server identity', async () => {
    await seedProtectedSettings(current());
    const file = asFile(backupJson({}, { syncServerUrl: 'http://new-lan.local:3005', syncFallbackUrl: '' }));
    const foreign = vi.fn<typeof fetch>(async (_input, init) => {
      expect(new Headers(init?.headers).has('Authorization')).toBe(false);
      return Response.json({ app: 'planaday', ok: true, serverId: 'srv_someone_else' });
    });
    const refused = await restoreBackupFile(file, { categories: ['connections'], fetchImpl: foreign });
    expect(refused.report.categoriesSkipped.map(s => s.id)).toContain('connections');
    expect(await getOrInitSettings()).toMatchObject({ syncServerUrl: 'http://planner.local:3005', syncAuthToken: 'fixture-current-token' });
    const same = vi.fn<typeof fetch>(async () => Response.json({ app: 'planaday', ok: true, serverId: 'srv_current' }));
    const refusedLookalike = await restoreBackupFile(file, { categories: ['connections'], fetchImpl: same });
    expect(refusedLookalike.report.categoriesSkipped.map(s => s.id)).toContain('connections');
    expect(foreign).not.toHaveBeenCalled();
    expect(same).not.toHaveBeenCalled();
    expect(await getOrInitSettings()).toMatchObject({ syncServerUrl: 'http://planner.local:3005', syncAuthToken: 'fixture-current-token', signedInServerId: 'srv_current' });
  });

  it('keeps local tombstones and skips unapproved workspace or shared-record assignments', async () => {
    await seedProtectedSettings(current());
    const deletedAt = '2026-02-02T12:00:00.000Z';
    await db.records.put(rec('rec_trash', { deletedAt, rev: 1 }));
    const restore = await restoreBackupFile(asFile(backupJson({
      records: [rec('rec_trash', { rev: 30 }), rec('rec_foreign', { workspaceId: 'ws_user_other' }),
        rec('rec_shared', { ownerUserId: 'usr_other', sharePermission: 'edit' })],
    })));
    expect(restore.report.records).toMatchObject({ conflictsKeptLocal: 1, unauthorized: 2 });
    expect(await db.records.get('rec_trash')).toMatchObject({ deletedAt });
    expect(await db.records.get('rec_foreign')).toBeUndefined();
    expect(await db.records.get('rec_shared')).toBeUndefined();
  });

  it('does not undo a same-revision replacement delivered by sync after the restore', async () => {
    await restoreBackupFile(asFile(backupJson({ records: [rec('rec_arrived')] })));
    const restored = (await db.records.get('rec_arrived'))!;
    await db.records.put({ ...restored, title: 'Synced change with the same revision' });
    expect(await undoLastRestore()).toMatchObject({ recordsTrashed: 0, skippedChangedSince: 1 });
    expect(await db.records.get('rec_arrived')).toMatchObject({ title: 'Synced change with the same revision', deletedAt: null });
  });

  it('validates records: ids, types, fields, sizes, duplicates, unknown types and prototype keys', async () => {
    await seedProtectedSettings(current());
    const polluted = '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}}}';
    const records = [
      rec('rec_good'),
      rec('bad\u0001id'),
      { ...rec('rec_no_payload'), payload: undefined },
      rec('rec_bad_rev', { rev: -1 }),
      rec('rec_bad_time', { updatedAt: 'yesterday' }),
      rec('rec_future', { type: 'holo_projection' as LifeRecord['type'] }),
      rec('rec_dup', { rev: 1, title: 'old copy' }),
      rec('rec_dup', { rev: 2, title: 'new copy' }),
      rec('rec_big', { payload: { blob: 'x'.repeat(4 * 1024 * 1024 + 10) } }),
    ];
    const text = backupJson({ records }).replace('"records":[', `"extra":${polluted},"records":[`);
    // The Restore panel applies its prepared preview. Reuse the same validated 4 MiB fixture here.
    const prepared = await prepareBackupRestore(asFile(text));
    const preview = prepared.preview;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(preview.records.valid).toBe(2);
    expect(preview.records.duplicateIds).toBe(1);
    expect(preview.invalidEntryCount).toBe(5);
    expect(preview.unsupported.join(' ')).toMatch(/holo_projection/);
    expect(preview.warnings.join(' ')).toMatch(/unsafe object key/);
    await applyBackupRestore(prepared, { categories: ['records'] });
    expect((await db.records.get('rec_dup'))?.title).toBe('new copy');
    expect(await db.records.count()).toBe(2);
  });

  it('rejects other formats, future formats and digest mismatches, and warns about newer app versions', async () => {
    await expect(previewBackup(asFile('{"format":"something-else","records":[]}'))).rejects.toThrow(/Invalid Planaday/);
    await expect(previewBackup(asFile('not json'))).rejects.toThrow(/not valid JSON/);
    const futureZip = zipSync({ 'dayplana-data.json': strToU8(backupJson()), 'manifest.json': strToU8(JSON.stringify({ formatVersion: 4 })) });
    await expect(previewBackup(asFile(futureZip))).rejects.toMatchObject({ code: 'FUTURE_FORMAT' });
    const badDigest = zipSync({ 'dayplana-data.json': strToU8(backupJson()), 'manifest.json': strToU8(JSON.stringify({ formatVersion: 3, dataSha256: 'a'.repeat(64) })) });
    await expect(previewBackup(asFile(badDigest))).rejects.toMatchObject({ code: 'DATA_DIGEST_MISMATCH' });
    const newer = await previewBackup(asFile(backupJson({ appVersion: '9.0.0', schemaVersion: 9, records: [rec('rec_a', { futureField: { kept: true } } as Partial<LifeRecord>)] })));
    expect(newer.newerThanThisApp).toBe(true);
    await seedProtectedSettings(current());
    await restoreBackupFile(asFile(backupJson({ appVersion: '9.0.0', records: [rec('rec_a', { futureField: { kept: true } } as Partial<LifeRecord>)] })));
    expect(await db.records.get('rec_a')).toMatchObject({ futureField: { kept: true } });
  });

  it('ignores traversal and absolute ZIP paths and refuses decompression bombs and oversize archives', async () => {
    const data = strToU8(backupJson({ records: [rec('rec_a')] }));
    const manifest = strToU8(JSON.stringify({ formatVersion: 3, dataSha256: await sha256Hex(data.slice().buffer) }));
    const sneaky = zipSync({ 'dayplana-data.json': data, 'manifest.json': manifest, '../evil.sh': strToU8('rm -rf /'), '/etc/passwd': strToU8('x'), 'C:/Windows/x.dll': strToU8('x') });
    const preview = await previewBackup(asFile(sneaky));
    expect(preview.invalidEntries.filter(i => i.kind === 'archive').map(i => i.reason)).toEqual(
      expect.arrayContaining(['Ignored path traversal', 'Ignored absolute path']));
    const bomb = zipSync({ 'dayplana-data.json': data, [`blobs/${'b'.repeat(64)}`]: new Uint8Array(8 * 1024 * 1024) }, { level: 9 });
    await expect(previewBackup(asFile(bomb))).rejects.toMatchObject({ code: 'DECOMPRESSION_BOMB' });
    await expect(importZipBackup(asFile(sneaky), { maxExpandedBytes: 10 })).rejects.toThrow(/expanded-size safety limit/);
  });

  it('verifies attachment checksums, skips damaged files, and stores executable content as inert downloads', async () => {
    await seedProtectedSettings(current());
    const good = strToU8('fixture photo bytes');
    const goodHash = await sha256Hex(good.slice().buffer);
    const exe = strToU8('MZ fixture');
    const exeHash = await sha256Hex(exe.slice().buffer);
    const damagedHash = await sha256Hex(strToU8('original').slice().buffer);
    const data = strToU8(backupJson({
      records: [rec('rec_a', { payload: { attachmentBlobIds: [goodHash] } })],
      blobsMeta: [
        { hash: goodHash, mimeType: 'image/png', name: 'photo.png', size: good.length, createdAt: '2026-01-01T00:00:00.000Z' },
        { hash: exeHash, mimeType: 'application/x-msdownload', name: 'setup.exe', size: exe.length, createdAt: '2026-01-01T00:00:00.000Z' },
        { hash: damagedHash, mimeType: 'image/png', name: 'damaged.png', size: 8, createdAt: '2026-01-01T00:00:00.000Z' },
        { hash: 'c'.repeat(64), mimeType: 'image/png', name: 'missing.png', size: 3, createdAt: '2026-01-01T00:00:00.000Z' },
      ],
    }));
    const zip = zipSync({
      'dayplana-data.json': data,
      'manifest.json': strToU8(JSON.stringify({ formatVersion: 3, dataSha256: await sha256Hex(data.slice().buffer) })),
      [`blobs/${goodHash}`]: good, [`blobs/${exeHash}`]: exe, [`blobs/${damagedHash}`]: strToU8('tampered'),
    });
    const preview = await previewBackup(asFile(zip));
    expect(preview.attachments).toMatchObject({ listed: 4, included: 2, invalid: 1, missing: 1, inertContent: 1 });
    expect(preview.records.referencesMissingAttachments).toBe(0);
    expect(preview.integrity.dataDigestVerified).toBe(true);
    const { report } = await restoreBackupFile(asFile(zip));
    expect(report.attachments).toMatchObject({ added: 2, invalid: 1, missing: 1 });
    expect((await db.blobs.get(exeHash))?.mimeType).toBe('application/octet-stream');
    expect((await db.blobs.get(goodHash))?.mimeType).toBe('image/png');
    expect(await db.blobs.get(damagedHash)).toBeUndefined();
  });

  it('leaves the device unchanged when the restore fails part-way [contract:backup.restore.safe:recovery]', async () => {
    await seedProtectedSettings(current());
    await db.records.put(rec('rec_existing', { title: 'Untouched' }));
    const bytes = strToU8('attachment');
    const hash = await sha256Hex(bytes.slice().buffer);
    const data = strToU8(backupJson({ records: [rec('rec_existing', { title: 'From backup', rev: 9 }), rec('rec_new')],
      blobsMeta: [{ hash, mimeType: 'text/plain', name: 'a.txt', size: bytes.length, createdAt: '2026-01-01T00:00:00.000Z' }] }));
    const zip = zipSync({ 'dayplana-data.json': data, [`blobs/${hash}`]: bytes });
    const before = await snapshotDb();
    vi.spyOn(db.blobs, 'bulkPut').mockRejectedValueOnce(new Error('disk full (simulated)'));
    await expect(restoreBackupFile(asFile(zip))).rejects.toThrow(/simulated/);
    expect(await snapshotDb()).toBe(before);
    expect(await getRestoreCheckpointSummary()).toBeNull();
  });

  it('refuses before writing when storage is insufficient', async () => {
    await seedProtectedSettings(current());
    vi.stubGlobal('navigator', { ...globalThis.navigator, storage: { estimate: async () => ({ quota: 1000, usage: 990 }) } });
    const before = await snapshotDb();
    await expect(restoreBackupFile(asFile(backupJson({ records: [rec('rec_a')] })))).rejects.toMatchObject({ code: 'INSUFFICIENT_STORAGE' });
    expect(await snapshotDb()).toBe(before);
  });

  it('refuses records from another account but still allows settings-only restore', async () => {
    await seedProtectedSettings(current());
    const file = asFile(backupJson({ records: [rec('rec_a')] }, { signedInUserId: 'usr_someone', signedInServerId: 'srv_current' }));
    const prepared = await prepareBackupRestore(file);
    expect(prepared.preview.accountMismatch).toBe(true);
    await expect(applyBackupRestore(prepared)).rejects.toBeInstanceOf(RestoreError);
    const { report } = await restoreBackupFile(file, { categories: ['appearance'] });
    expect(report.settingsKeysChanged).toContain('themePresetId');
    expect(await db.records.get('rec_a')).toBeUndefined();
  });

  it('keeps restored alarms off and keeps local deletions', async () => {
    await seedProtectedSettings(current());
    const alarm = rec('alm_1', { type: 'alarm', payload: { time: '07:00', enabled: true, repeatDays: [1] } });
    await db.records.put({ ...alarm, deletedAt: '2026-07-01T00:00:00.000Z', rev: 3 });
    const { report } = await restoreBackupFile(asFile(backupJson({ records: [alarm, rec('alm_2', { type: 'alarm', payload: { time: '08:00', enabled: true } })] })));
    expect((await db.records.get('alm_1'))?.deletedAt).toBeTruthy();
    expect((await db.records.get('alm_2'))?.payload).toMatchObject({ enabled: false });
    expect(report.records.alarmsKeptOff).toBe(1);
  });

  it('round-trips a real ZIP export and can undo the restore without hard-deleting anything [contract:backup.restore.safe:import_export,recovery]', async () => {
    await seedProtectedSettings(current());
    const kept = await createRecord('note', 'Original', { content: 'v1' });
    const photo = await storeBlob(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'p.png');
    await updateSettings({ themePresetId: 'theme-at-backup' });
    const zip = await exportFullZipBackup();
    expect(JSON.parse(await exportFullJsonBackup()).exportedFrom).toEqual({ platform: 'web' });
    await db.records.delete(kept.id);
    await updateSettings({ themePresetId: 'theme-after-backup' });
    const { report } = await restoreBackupFile(zip, { categories: ['records', 'attachments', 'appearance'] });
    expect(report).toMatchObject({ verified: true, records: { added: 1 } });
    expect((await getOrInitSettings()).themePresetId).toBe('theme-at-backup');
    expect(await db.blobs.get(photo.hash)).toBeTruthy();
    expect(await getRestoreCheckpointSummary()).toMatchObject({ addedRecords: 1, settingsKeys: 1 });
    const undo = await undoLastRestore();
    expect(undo).toMatchObject({ recordsTrashed: 1, settingsReverted: ['themePresetId'] });
    expect((await db.records.get(kept.id))?.deletedAt).toBeTruthy();
    expect((await getOrInitSettings()).themePresetId).toBe('theme-after-backup');
    expect(await getRestoreCheckpointSummary()).toBeNull();
  });

  it('undo leaves records alone that changed after the restore [contract:backup.restore.safe:recovery]', async () => {
    await seedProtectedSettings(current());
    await db.records.put(rec('rec_y', { title: 'Before', rev: 1 }));
    await restoreBackupFile(asFile(backupJson({ records: [rec('rec_y', { title: 'Restored', rev: 4 })] })), { categories: ['records'] });
    await updateRecord('rec_y', { title: 'Edited after restore' });
    const undo = await undoLastRestore();
    expect(undo.skippedChangedSince).toBe(1);
    expect((await db.records.get('rec_y'))?.title).toBe('Edited after restore');
  });

  it('reports links to missing items and records that reference unusable attachments', async () => {
    await db.records.put(rec('rec_on_device'));
    const missing = 'd'.repeat(64);
    const preview = await previewBackup(asFile(backupJson({
      records: [
        rec('rec_a', { links: [{ targetId: 'rec_b', relation: 'mentions' }, { targetId: 'rec_on_device', relation: 'mentions' }, { targetId: 'rec_gone', relation: 'mentions' }] as LifeRecord['links'] }),
        rec('rec_b', { payload: { attachmentBlobIds: [missing] } }),
      ],
      blobsMeta: [{ hash: missing, mimeType: 'image/png', name: 'gone.png', size: 3, createdAt: '2026-01-01T00:00:00.000Z' }],
    })));
    expect(preview.records.brokenLinks).toBe(1);
    expect(preview.warnings.join(' ')).toContain('1 link(s) point to items');
    const zipData = strToU8(backupJson({ records: [rec('rec_b', { payload: { attachmentBlobIds: [missing] } })],
      blobsMeta: [{ hash: missing, mimeType: 'image/png', name: 'gone.png', size: 3, createdAt: '2026-01-01T00:00:00.000Z' }] }));
    const zipped = await previewBackup(asFile(zipSync({ 'dayplana-data.json': zipData })));
    expect(zipped.records.referencesMissingAttachments).toBe(1);
  });

  it('restores an older 5.0.x JSON backup without the new metadata [contract:backup.restore.safe:migration]', async () => {
    await seedProtectedSettings(current());
    const legacy = JSON.parse(backupJson({ records: [rec('rec_legacy')] }));
    delete legacy.appVersion;
    delete legacy.schemaVersion;
    const { preview, report } = await restoreBackupFile(asFile(JSON.stringify(legacy)));
    expect(preview.platform).toBeNull();
    expect(report.records.added).toBe(1);
  });
});
