import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { createArtistAttribution, loadArtistAttribution, readArtistCreditDefault, saveArtistCreditEdit } from '../src/core/musicArtistAttribution';
import {
  allocateArtistCredit, encodeArtistCreditPolicy, readArtistCreditPolicy, readArtistCreditRecord, resolveArtistCredit, shareWeights,
  type ArtistCredit, type ArtistCreditPolicy, type ArtistCreditRole,
} from '../src/core/musicArtistCredits';
import {
  buildEntityRankings, buildListeningDashboardReport, buildMusicWrapped, exportListeningHistoryCsv, musicAnalytics,
} from '../src/core/musicAnalytics';
import { computePlaylistStatistics } from '../src/core/musicPlaylistStats';
import { musicRatings } from '../src/core/musicRatings';
import { offlineMusicDb, type ListeningSessionEvent } from '../src/core/offlineMusic';
import type { NavidromeTrack } from '../src/core/navidrome';

const scope = 'local_primary';
const serverId = 'weighted-fixture';
const weighted: ArtistCreditPolicy = { mode: 'all', allocation: 'role_weighted' };
const separateWeighted: ArtistCreditPolicy = { mode: 'separate', allocation: 'role_weighted' };
const base = { serverId, album: 'Album', albumArtist: 'Various Artists', durationSec: 360 };
const c = (name: string, role: ArtistCreditRole): ArtistCredit => ({ name, providerId: name.toLowerCase().replace(/\W+/g, '-'), role });
const track = (id: string, artist: string, credits: ArtistCredit[], durationSec = 360): NavidromeTrack =>
  ({ ...base, id, title: id, artist, artistId: credits[0]?.providerId, artistCredits: credits, durationSec }) as NavidromeTrack;

function event(id: string, t: NavidromeTrack, listenedSec: number, patch: Partial<ListeningSessionEvent> = {}): ListeningSessionEvent {
  return {
    ...t, id, trackId: t.id, profileScope: scope, listenedSec, uniqueCoveredSec: listenedSec, uniqueCoveragePct: 100,
    outcome: 'completed', qualifiedPlay: true, completedPlay: true, skipped: false, earlySkip: false, lateSkip: false,
    isRepeat: false, offline: true, deviceId: 'phone', originDeviceId: 'phone', syncState: 0,
    startedAt: '2026-11-20T12:00:00Z', endedAt: '2026-11-20T12:06:00Z', dateIso: '2026-11-20', hourOfDay: 12,
    source: 'planaday_android_media3', ...patch,
  } as ListeningSessionEvent;
}

beforeEach(async () => {
  await db.records.where('type').equals('music_artist_credit').delete();
  await db.outbox.clear();
  await offlineMusicDb.listeningEvents.clear();
  await offlineMusicDb.musicSyncMeta.clear();
  musicAnalytics.__resetForTests();
  musicRatings.__resetForTests();
});

describe('Prompt 1.10B role-weighted credit (2:1)', () => {
  it('matches the required calculation table for any collaboration size', () => {
    const table: Array<[number, number, number, number | null]> = [
      [1, 0, 100, null], [2, 0, 50, null], [3, 0, 33.3333, null], [1, 1, 66.6667, 33.3333], [1, 2, 50, 25],
      [2, 1, 40, 20], [2, 2, 33.3333, 16.6667], [1, 3, 40, 20], [3, 1, 28.5714, 14.2857], [3, 2, 25, 12.5], [5, 5, 13.3333, 6.6667],
    ];
    for (const [mains, guests, mainPct, guestPct] of table) {
      const roles: ArtistCreditRole[] = [...Array(mains).fill('co_primary'), ...Array(guests).fill('featured')];
      const w = shareWeights(roles, 'role_weighted');
      expect(w[0] * 100).toBeCloseTo(mainPct, 3);
      if (guestPct !== null) expect(w[mains] * 100).toBeCloseTo(guestPct, 3);
      if (guests) expect(w[0] / w[mains]).toBeCloseTo(2, 12);
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    }
    // Arbitrary sizes, not a hard-coded list.
    for (let mains = 0; mains <= 12; mains++) {
      for (let guests = 0; guests <= 12; guests++) {
        const roles: ArtistCreditRole[] = [...Array(mains).fill('lead'), ...Array(guests).fill('featured')];
        const w = shareWeights(roles, 'role_weighted');
        if (!roles.length) { expect(w).toEqual([]); continue; }
        expect(w.every((x) => Number.isFinite(x) && x > 0)).toBe(true);
        expect(Math.abs(w.reduce((a, b) => a + b, 0) - 1)).toBeLessThan(1e-12);
        if (mains) expect(w[0]).toBeCloseTo(2 / (2 * mains + guests), 12);
      }
    }
  });

  it('reproduces examples A, B and C on the dashboard while global totals stay actual', async () => {
    const a = track('example-a', 'Lead A feat. Guest A', [c('Lead A', 'lead'), c('Guest A', 'featured')], 360);
    const b = track('example-b', 'Lead B feat. Guest B1 & Guest B2', [c('Lead B', 'lead'), c('Guest B1', 'featured'), c('Guest B2', 'featured')], 480);
    const cc = track('example-c', 'Main C1 & Main C2 feat. Guest C', [c('Main C1', 'co_primary'), c('Main C2', 'co_primary'), c('Guest C', 'featured')], 300);
    for (const [t, sec, expected] of [
      [a, 360, [['Lead A', 240, 2 / 3], ['Guest A', 120, 1 / 3]]],
      [b, 480, [['Lead B', 240, 0.5], ['Guest B1', 120, 0.25], ['Guest B2', 120, 0.25]]],
      [cc, 300, [['Main C1', 120, 0.4], ['Main C2', 120, 0.4], ['Guest C', 60, 0.2]]],
    ] as const) {
      await offlineMusicDb.listeningEvents.clear();
      musicAnalytics.__resetForTests();
      await offlineMusicDb.listeningEvents.put(event(`ev-${t.id}`, t, sec));
      const report = await buildListeningDashboardReport({ profileScope: scope, artistPolicy: weighted });
      const rows = report.topArtists.map((r) => [r.label, r.totalListenedSec, r.completedPlays] as const);
      expect(rows.length).toBe(expected.length);
      for (const [label, seconds, plays] of expected) {
        const row = rows.find(([l]) => l === label)!;
        expect(row[1]).toBeCloseTo(seconds, 9);
        expect(row[2]).toBeCloseTo(plays, 12);
      }
      // Global invariants: one actual listen of its real length.
      expect([report.totalListenedSec, report.qualifiedPlays, report.measuredEventsCount]).toEqual([sec, 1, 1]);
    }
  });

  it('keeps the denominator when filtering primary or featured views and leaves main-only and legacy behaviour unchanged', () => {
    const t = track('filter', 'Lead feat. Guest', [c('Lead', 'lead'), c('Guest', 'featured')]);
    const resolved = resolveArtistCredit(t);
    const featured = allocateArtistCredit(serverId, t, resolved, separateWeighted, 'featured');
    const primary = allocateArtistCredit(serverId, t, resolved, separateWeighted, 'primary');
    expect(featured.map((s) => [s.label, s.weight])).toEqual([['Guest', 1 / 3]]);
    expect(primary.map((s) => [s.label, s.weight])).toEqual([['Lead', 2 / 3]]);
    expect(allocateArtistCredit(serverId, t, resolved, { mode: 'main', allocation: 'role_weighted' }).map((s) => [s.label, s.weight])).toEqual([['Lead', 1]]);
    expect(allocateArtistCredit(serverId, t, resolved, { mode: 'legacy', allocation: 'role_weighted' }).map((s) => [s.label, s.weight])).toEqual([['Lead feat. Guest', 1]]);
    // Full Credit and Equal Split are unchanged.
    expect(allocateArtistCredit(serverId, t, resolved, { mode: 'all', allocation: 'full' }).map((s) => s.weight)).toEqual([1, 1]);
    expect(allocateArtistCredit(serverId, t, resolved, { mode: 'all', allocation: 'equal' }).map((s) => s.weight)).toEqual([0.5, 0.5]);
  });

  it('handles duplicate identities, conflicting roles, unresolved roles and malformed credits without inventing artists', () => {
    // Same performer credited as primary and featured counts once with primary weight.
    const dup = track('dup', 'X feat. Y', [c('X', 'lead'), c('Y', 'featured'), c('X', 'featured')]);
    expect(allocateArtistCredit(serverId, dup, resolveArtistCredit(dup), weighted).map((s) => [s.label, s.role, s.weight]))
      .toEqual([['X', 'primary', 2 / 3], ['Y', 'featured', 1 / 3]]);
    // Unknown roles carry a neutral weight of 1.
    const partialCredits = [c('P', 'lead'), c('Q', 'unknown'), c('R', 'featured')];
    const partial = track('partial', 'Untitled credit', partialCredits);
    const unresolvedRole = { credits: partialCredits, provenance: 'provider' as const, unresolved: true };
    expect(allocateArtistCredit(serverId, partial, unresolvedRole, weighted).map((s) => [s.label, s.role, s.weight]))
      .toEqual([['P', 'primary', 0.5], ['Q', 'unknown', 0.25], ['R', 'featured', 0.25]]);
    // All roles unresolved: an equal split.
    const unknown = track('unknown', 'U & V', [c('U', 'unknown'), c('V', 'unknown')]);
    expect(allocateArtistCredit(serverId, unknown, resolveArtistCredit(unknown), weighted).map((s) => s.weight)).toEqual([0.5, 0.5]);
    // Unresolvable text keeps one combined, unresolved credit; punctuated names stay whole.
    const text = { ...base, id: 'text', title: 'text', artist: 'Florence + The Machine & Someone' } as NavidromeTrack;
    const textShares = allocateArtistCredit(serverId, text, resolveArtistCredit(text), weighted);
    expect(textShares.map((s) => [s.label, s.weight])).toEqual([['Florence + The Machine & Someone', 1]]);
    const duo = { ...base, id: 'duo', title: 'duo', artist: 'Simon & Garfunkel', artistId: 'sg' } as NavidromeTrack;
    expect(createArtistAttribution(weighted, 'combined', [duo]).shares(duo).map((s) => [s.label, s.weight])).toEqual([['Simon & Garfunkel', 1]]);
    // No usable weights cannot produce NaN.
    expect(shareWeights(['lead', 'featured'], 'role_weighted', { primary: 0, featured: 0, unknown: 0 })).toEqual([0.5, 0.5]);
    expect(shareWeights(['lead'], 'role_weighted', { primary: Number.NaN, featured: 1, unknown: 1 })).toEqual([1]);
  });

  it('applies the same allocation to rankings, wrapped, playlists and exports and keeps unrounded precision over large histories', async () => {
    const t = track('big', 'Lead feat. Guest', [c('Lead', 'lead'), c('Guest', 'featured')], 180);
    const rows = Array.from({ length: 100_000 }, (_, i) => event(`big-${i}`, { ...t, id: `song-${i % 997}` } as NavidromeTrack, 180));
    const time = (policy: ArtistCreditPolicy) => {
      const start = performance.now();
      const ranks = buildEntityRankings(rows, scope, 'artist', 'totalListenedSec', { artistAttribution: createArtistAttribution(policy) });
      return { ranks, ms: performance.now() - start };
    };
    const full = time({ mode: 'all', allocation: 'full' });
    const equal = time({ mode: 'all', allocation: 'equal' });
    const role = time(weighted);
    const sum = (r: typeof role.ranks) => r.reduce((total, row) => total + row.totalListenedSec, 0);
    expect(sum(full.ranks)).toBe(2 * 18_000_000); // Full Credit intentionally overlaps.
    expect(sum(equal.ranks)).toBeCloseTo(18_000_000, 3);
    expect(sum(role.ranks)).toBeCloseTo(18_000_000, 3);
    const lead = role.ranks.find((r) => r.label === 'Lead')!;
    const guest = role.ranks.find((r) => r.label === 'Guest')!;
    expect(lead.totalListenedSec).toBeCloseTo(12_000_000, 3);
    expect(guest.totalListenedSec).toBeCloseTo(6_000_000, 3);
    expect(lead.qualifiedPlays + guest.qualifiedPlays).toBeCloseTo(100_000, 6);
    expect(role.ms).toBeLessThan(8000);
    console.info(`[100k role-weighted ranking] full=${full.ms.toFixed(1)}ms equal=${equal.ms.toFixed(1)}ms role=${role.ms.toFixed(1)}ms`);

    const few = rows.slice(0, 3);
    await offlineMusicDb.listeningEvents.bulkPut(few);
    const context = createArtistAttribution(weighted);
    const wrapped = await buildMusicWrapped(scope, 'lifetime', { artistAttribution: context });
    expect(wrapped.topArtists.map((a) => [a.label, a.totalListenedSec])).toEqual([['Lead', 360], ['Guest', 180]]);
    expect(wrapped.topArtists.reduce((s, a) => s + a.qualifiedPlays, 0)).toBeCloseTo(3, 12);
    const playlist = computePlaylistStatistics(
      { id: 'p', name: 'P', kind: 'manual', tracks: [{ track: { ...t, id: 'song-0' } } as never] }, few, new Map(), context);
    const artistRows = (playlist as unknown as { topArtists?: Array<{ label: string; totalListenedSec?: number; listenedSec?: number }> }).topArtists;
    if (artistRows) expect(artistRows.map((r) => r.label)).toEqual(expect.arrayContaining(['Lead', 'Guest']));
    const csv = exportListeningHistoryCsv(few, context);
    expect(csv).toContain('role_weighted');
    expect(csv).toContain('0.6666666666666666');
    expect(await offlineMusicDb.listeningEvents.toArray()).toEqual(few);
  }, 30_000);

  it('stores the preference in a form older clients and servers accept and restores it on newer clients', async () => {
    expect(encodeArtistCreditPolicy(weighted)).toEqual({ mode: 'all', allocation: 'equal', weighting: 'role_2_1' });
    expect(readArtistCreditPolicy(encodeArtistCreditPolicy(weighted))).toEqual(weighted);
    expect(readArtistCreditPolicy({ mode: 'separate', allocation: 'equal', weighting: 'future_3_1' })).toEqual({ mode: 'separate', allocation: 'equal' });
    expect(readArtistCreditPolicy({ mode: 'all', allocation: 'banana' })).toBeUndefined();
    // The 5.0.20 parser accepted only full and equal and ignored extra fields.
    const legacyParse = (v: { mode: string; allocation: string }) => (['full', 'equal'].includes(v.allocation) ? { mode: v.mode, allocation: v.allocation } : undefined);
    expect(legacyParse(encodeArtistCreditPolicy(weighted) as { mode: string; allocation: string })).toEqual({ mode: 'all', allocation: 'equal' });

    await saveArtistCreditEdit(scope, { kind: 'preference', policy: { mode: 'separate', allocation: 'role_weighted' } });
    const stored = await db.records.where('type').equals('music_artist_credit').first();
    expect((stored!.payload as { policy: unknown }).policy).toEqual({ mode: 'separate', allocation: 'equal', weighting: 'role_2_1' });
    expect(readArtistCreditRecord(stored!.payload)).toMatchObject({ kind: 'preference', policy: { mode: 'separate', allocation: 'role_weighted' } });
    expect(await readArtistCreditDefault(scope)).toEqual({ mode: 'separate', allocation: 'role_weighted' });
    // Switching to an incompatible mode keeps the saved allocation.
    await saveArtistCreditEdit(scope, { kind: 'preference', policy: { mode: 'main', allocation: 'role_weighted' } });
    await saveArtistCreditEdit(scope, { kind: 'preference', policy: { mode: 'all', allocation: (await readArtistCreditDefault(scope)).allocation } });
    expect((await loadArtistAttribution(scope)).policy).toEqual(weighted);
  });

  it('server validation accepts the stored form and rejects malformed weighting markers', async () => {
    const { decideMusicOperation } = await import('../server/musicSync');
    const principal = { userId: 'user1', privateWorkspaceId: 'ws1' };
    const decide = (policy: unknown) => decideMusicOperation({
      op: { operation: 'upsert', record: {
        id: 'mac_user1_pref', type: 'music_artist_credit', workspaceId: 'ws1',
        payload: { kind: 'preference', profileScope: 'u_srv_user1_primary', changeId: 'credit_1', changedAt: 1, policy },
      } } as never,
      existing: null, principal, effectiveDeviceId: 'dev', serverId: 'srv', accountInstallations: () => new Set(['dev']),
    });
    expect(decide(encodeArtistCreditPolicy(weighted)).action).toBe('apply');
    expect(decide({ mode: 'all', allocation: 'full' }).action).toBe('apply');
    expect(decide({ mode: 'all', allocation: 'role_weighted' }).action).toBe('reject');
    expect(decide({ mode: 'all', allocation: 'equal', weighting: 'Bad Marker!' }).action).toBe('reject');
    expect(decide({ mode: 'all', allocation: 'full', weighting: 'role_2_1' }).action).toBe('reject');
  });

  it('preserves encoded wire format across replace-mode backup restore, undoLastRestore, and unrelated older-client sync/settings edits', async () => {
    const { exportFullZipBackup } = await import('../src/core/backup');
    const { applyBackupRestore, prepareBackupRestore, undoLastRestore } = await import('../src/core/restore');
    const { decideMusicOperation } = await import('../server/musicSync');
    const { createDefaultSettings } = await import('../src/core/db');

    // Configure signed-in profile with Role-Weighted Credit (2:1)
    const userScope = 'u_srv1_usr_owner_primary';
    const baseSettings = createDefaultSettings();
    const privateWsId = baseSettings.activeWorkspaceId;
    const settings = {
      ...baseSettings,
      signedInUserId: 'usr_owner',
      signedInServerId: 'srv1',
    };
    await db.settings.put(settings);
    await saveArtistCreditEdit(userScope, { kind: 'preference', policy: weighted });

    // Export ZIP backup containing Role-Weighted Credit (2:1)
    const zipWeighted = await exportFullZipBackup();

    // Change device locally to Full Credit, then restore backup in REPLACE mode
    await saveArtistCreditEdit(userScope, { kind: 'preference', policy: { mode: 'all', allocation: 'full' } });
    await db.outbox.clear();
    const prepared = await prepareBackupRestore(zipWeighted);
    const report = await applyBackupRestore(prepared, { categories: ['music_data'], mode: 'replace' });
    expect(report.ok).toBe(true);
    expect(report.records.replaced).toBe(1);

    // Verify stored record AND queued outbox op BOTH keep server-accepted wire encoding (allocation:'equal', weighting:'role_2_1')
    const afterReplace = await db.records.where('type').equals('music_artist_credit').first();
    expect((afterReplace!.payload as { policy: unknown }).policy).toEqual({ mode: 'all', allocation: 'equal', weighting: 'role_2_1' });
    const outboxAfterReplace = await db.outbox.toArray();
    expect(outboxAfterReplace).toHaveLength(1);
    const principal = { userId: 'usr_owner', privateWorkspaceId: privateWsId };
    expect(decideMusicOperation({
      op: { operation: 'upsert', record: outboxAfterReplace[0].record } as never,
      existing: null, principal, effectiveDeviceId: 'dev', serverId: 'srv1', accountInstallations: () => new Set(['dev']),
    }).action).toBe('apply');

    // Now test undoLastRestore reverting BACK TO Role-Weighted Credit (2:1):
    // Export backup with Full Credit, restore it in replace mode over Role-Weighted Credit, then undo!
    await saveArtistCreditEdit(userScope, { kind: 'preference', policy: { mode: 'all', allocation: 'full' } });
    const zipFull = await exportFullZipBackup();
    await saveArtistCreditEdit(userScope, { kind: 'preference', policy: weighted });
    await db.outbox.clear();
    const preparedFull = await prepareBackupRestore(zipFull);
    await applyBackupRestore(preparedFull, { categories: ['music_data'], mode: 'replace' });
    expect((await readArtistCreditDefault(userScope, settings)).allocation).toBe('full');
    await db.outbox.clear();

    const undo = await undoLastRestore();
    expect(undo.recordsReverted).toBe(1);
    expect((await readArtistCreditDefault(userScope, settings)).allocation).toBe('role_weighted');
    const afterUndo = await db.records.where('type').equals('music_artist_credit').first();
    expect((afterUndo!.payload as { policy: unknown }).policy).toEqual({ mode: 'all', allocation: 'equal', weighting: 'role_2_1' });
    const outboxAfterUndo = await db.outbox.toArray();
    expect(outboxAfterUndo).toHaveLength(1);
    expect(decideMusicOperation({
      op: { operation: 'upsert', record: outboxAfterUndo[0].record } as never,
      existing: null, principal, effectiveDeviceId: 'dev', serverId: 'srv1', accountInstallations: () => new Set(['dev']),
    }).action).toBe('apply');

    // Unrelated settings edits (e.g. from an older 5.0.20 client changing musicConfig) never touch the separate preference record.
    await db.settings.put({ ...settings, musicConfig: { ...settings.musicConfig!, eqEnabled: true } });
    const afterUnrelatedSettings = await db.records.where('type').equals('music_artist_credit').first();
    expect((afterUnrelatedSettings!.payload as { policy: unknown }).policy).toEqual({ mode: 'all', allocation: 'equal', weighting: 'role_2_1' });
    expect((await readArtistCreditDefault(userScope)).allocation).toBe('role_weighted');
  });
});
