import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { backfillArtistCredits, createArtistAttribution, loadArtistAttribution, readArtistBackfill, saveArtistCreditEdit } from '../src/core/musicArtistAttribution';
import { allocateArtistCredit, readProviderArtistCredits, resolveArtistCredit, type ArtistCreditPolicy } from '../src/core/musicArtistCredits';
import {
  buildEntityRankings, buildListeningDashboardReport, buildMusicWrapped, exportListeningHistoryCsv,
  exportListeningStatsJson, getListeningDailySummaryMap, getListeningDigestForDate, musicAnalytics,
} from '../src/core/musicAnalytics';
import { enrichTrackForLibrary, musicCatalog } from '../src/core/musicCatalog';
import { computeArtistCompletion } from '../src/core/musicDiagnostics';
import { computePlaylistStatistics } from '../src/core/musicPlaylistStats';
import { evaluateSmartCondition } from '../src/core/musicSmartPlaylists';
import { musicRatings } from '../src/core/musicRatings';
import { offlineMusicDb, type ListeningSessionEvent } from '../src/core/offlineMusic';
import type { NavidromeTrack } from '../src/core/navidrome';

const scope = 'local_primary';
const serverId = 'artist-fixture';
const base = { title: 'Collaboration', serverId, album: 'Compilation', albumArtist: 'Various Artists', durationSec: 240 };
const all: ArtistCreditPolicy = { mode: 'all', allocation: 'full' };
const split: ArtistCreditPolicy = { mode: 'all', allocation: 'equal' };
const separate: ArtistCreditPolicy = { mode: 'separate', allocation: 'full' };
const guest = { name: 'B', providerId: 'b', role: 'featured' as const };
const lead = { name: 'A', providerId: 'a', role: 'lead' as const };
const collab = { ...base, id: 'collab', artist: 'A feat. B', artistId: 'a', artistCredits: [lead, guest] };

function event(id: string, track: NavidromeTrack = collab, patch: Partial<ListeningSessionEvent> = {}): ListeningSessionEvent {
  return {
    ...track, id, trackId: track.id, profileScope: scope, listenedSec: 240, uniqueCoveredSec: 240, uniqueCoveragePct: 100,
    outcome: 'completed', qualifiedPlay: true, completedPlay: true, skipped: false, earlySkip: false, lateSkip: false,
    isRepeat: false, offline: true, deviceId: 'phone', originDeviceId: 'phone', syncState: 0,
    startedAt: '2026-11-12T12:00:00Z', endedAt: '2026-11-12T12:04:00Z', dateIso: '2026-11-12', hourOfDay: 12,
    source: 'planaday_android_media3', ...patch,
  };
}

beforeEach(async () => {
  await db.records.where('type').equals('music_artist_credit').delete();
  await db.outbox.clear();
  await offlineMusicDb.listeningEvents.clear();
  await offlineMusicDb.ratings.clear();
  await offlineMusicDb.musicSyncMeta.clear();
  musicAnalytics.__resetForTests();
  musicRatings.__resetForTests();
});

describe('Prompt 1.9 artist credits', () => {
  it('gives the same four-minute event distinct full, split, lead, role and legacy views', async () => {
    await offlineMusicDb.listeningEvents.put(event('one'));
    for (const [policy, role, expected] of [
      [all, 'combined', [['A', 240, 1], ['B', 240, 1]]],
      [split, 'combined', [['A', 120, 0.5], ['B', 120, 0.5]]],
      [{ mode: 'main', allocation: 'full' }, 'combined', [['A', 240, 1]]],
      [separate, 'primary', [['A', 240, 1]]],
      [separate, 'featured', [['B', 240, 1]]],
      [{ mode: 'legacy', allocation: 'full' }, 'combined', [['A feat. B', 240, 1]]],
    ] as const) {
      const result = await buildListeningDashboardReport({ profileScope: scope, artistPolicy: policy, artistRole: role });
      expect(result.topArtists.map((r) => [r.label, r.totalListenedSec, r.completedPlays])).toEqual(expected);
      expect([result.totalListenedSec, result.qualifiedPlays, result.measuredEventsCount, result.uniqueAlbumsPlayed]).toEqual([240, 1, 1, 1]);
      expect(result.byDevice[0].totalListenedSec).toBe(240);
      expect(result.byDay[0].minutes).toBe(4);
    }
    expect(await offlineMusicDb.listeningEvents.toArray()).toEqual([event('one')]);
  });

  it('keeps whole punctuated names, requires evidence for legacy joins and preserves distinct provider IDs', () => {
    const florence = { ...base, id: 'f', artist: 'Florence + The Machine', artistCredits: [{ name: 'Florence + The Machine', providerId: 'f', role: 'lead' as const }] };
    const simon = { ...base, id: 's', artist: 'Simon & Garfunkel', artistCredits: [{ name: 'Simon & Garfunkel', providerId: 's', role: 'lead' as const }] };
    const taylor = { ...base, id: 't', artist: 'Taylor Swift', artistId: 't' };
    const post = { ...base, id: 'p', artist: 'Post Malone', artistId: 'p' };
    const context = createArtistAttribution(all, 'combined', [florence, simon, taylor, post]);
    expect(context.shares(florence).map((c) => c.label)).toEqual(['Florence + The Machine']);
    expect(context.shares(simon).map((c) => c.label)).toEqual(['Simon & Garfunkel']);
    expect(context.shares({ ...base, artist: 'Taylor Swift & Florence + The Machine' }).map((c) => c.label)).toEqual(['Taylor Swift', 'Florence + The Machine']);
    expect(context.shares({ ...base, artist: 'TAYLOR SWIFT • Post Malone' }).map((c) => c.entityId)).toEqual(['t', 'p']);
    expect(context.resolve({ ...base, artist: 'Taylor Swift & Unverified Band' }).resolved.unresolved).toBe(true);
    expect(context.resolve({ ...base, artist: 'Various Artists' }).resolved.unresolved).toBe(true);
    const names = context.shares({ ...base, artist: 'Same • Same', artistCredits: [
      { ...lead, name: 'Same' }, { ...guest, name: 'Same' }, { ...guest, name: 'SAME' },
    ] });
    expect(names.map((c) => c.entityId)).toEqual(['a', 'b']);
    expect(names[0].key).not.toBe(names[1].key);
    expect(context.shares({ ...base, serverId: 'different', artist: 'Taylor Swift', artistId: 't' })[0].key).not.toBe(context.shares(taylor)[0].key);
  });

  it('uses structured track performers and explicit roles, and rejects album and composing credits', () => {
    const raw = {
      artists: [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Béla' }, { id: 'c', name: 'C' }],
      albumArtists: [{ id: 'va', name: 'Various Artists' }],
      contributors: [{ role: 'composer', artist: { id: 'x', name: 'Composer' } }, { role: 'featured', artist: { id: 'b', name: 'Béla' } }],
    };
    const track = { artist: 'Ana & C (featuring Béla)', artistCredits: readProviderArtistCredits(raw) };
    const resolved = resolveArtistCredit(track);
    expect(resolved.credits.map((c) => [c.name, c.role])).toEqual([['Ana', 'co_primary'], ['Béla', 'featured'], ['C', 'co_primary']]);
    const credited = allocateArtistCredit(serverId, track, resolved, split);
    expect(credited.reduce((sum, c) => sum + c.weight, 0)).toBeCloseTo(1);
    expect(resolveArtistCredit({ artist: 'A ft. B Feat. C' }).credits.map((c) => c.role)).toEqual(['lead', 'featured', 'featured']);
    expect(resolveArtistCredit({ artist: 'A with B', artistCredits: [{ ...lead, role: 'unknown' }, { ...guest, role: 'unknown' }] }).unresolved).toBe(true);
  });

  it('uses exact historical track metadata, distinct ratings, role-specific history and the selected filters in exports', async () => {
    await musicCatalog.upsertTracks(scope, [collab]);
    const solo = { ...base, id: 'solo', artist: 'B', artistId: 'b', artistCredits: [{ ...guest, role: 'lead' as const }] };
    const rows = [
      event('one', collab, { artistCredits: undefined }),
      event('two', collab, { qualifiedPlay: false, completedPlay: false, skipped: true, listenedSec: 12, uniqueCoveragePct: 5, outcome: 'early_skip' }),
      event('three', solo, { originDeviceId: 'desk', offline: false }),
    ];
    await offlineMusicDb.listeningEvents.bulkPut(rows);
    await musicRatings.setRating(scope, collab, 17, { source: 'planaday', syncToNavidrome: false });
    await musicRatings.setRating(scope, solo, 13, { source: 'planaday', syncToNavidrome: false });
    const context = await loadArtistAttribution(scope, { policy: separate, events: rows, catalog: [collab, solo] });
    const report = await buildListeningDashboardReport({ profileScope: scope, artistAttribution: context, deviceIds: ['phone'], playbackMode: 'offline' });
    expect(report.topArtists.find((x) => x.label === 'B')?.totalListenedSec).toBe(252);
    const catalogTracks = [collab, solo, collab].map((t) => enrichTrackForLibrary(t, scope, new Set()));
    const ranks = buildEntityRankings(rows, scope, 'artist', 'avgRatingHalfStars', { catalogTracks, artistAttribution: context });
    const b = ranks.find((r) => r.entityId === 'b')!;
    expect([b.ratedTracksCount, b.catalogTracksCount, b.uniqueSongsExplored, b.avgRatingHalfStars]).toEqual([2, 2, 2, 15]);
    const featured = context.withPolicy({ ...separate, allocation: 'equal' }, 'featured');
    const digest = await getListeningDigestForDate(scope, '2026-11-12', ['desk'], { artistAttribution: featured });
    expect(digest.uniqueArtists).toEqual([]);
    const wrapped = await buildMusicWrapped(scope, 'annual', { anchorDateIso: '2026-11-12', artistAttribution: featured, deviceIds: ['phone'] });
    expect(wrapped.topArtists.map((r) => [r.label, r.totalListenedSec, r.skipCount])).toEqual([['B', 126, 0.5]]);
    expect(wrapped.totalMinutes).toBe(4.2);
    expect(JSON.parse(exportListeningStatsJson(report)).events).toHaveLength(2);
    expect(exportListeningHistoryCsv(report.events, featured)).toContain('separate,equal,featured');
    expect(computePlaylistStatistics({ id: 'x', name: 'X', kind: 'manual', tracks: catalogTracks }, rows, new Map(), context).uniqueArtists).toBe(2);
    expect(computeArtistCompletion(catalogTracks, context).find((r) => r.artistId === 'b')?.totalTracks).toBe(2);
    expect(evaluateSmartCondition(catalogTracks[0], { id: 'x', kind: 'condition', field: 'featuredArtist', operator: 'equals', value: 'B' }, undefined, context)).toBe(true);
  });

  it('keeps preferences and explicit corrections through cancellation, restart, undo and reset without changing events', async () => {
    const ambiguous = { ...base, id: 'original', artist: 'A & Unverified' };
    const rows = Array.from({ length: 520 }, (_, i) => event(`fixture-${String(i).padStart(4, '0')}`, ambiguous));
    await offlineMusicDb.listeningEvents.bulkPut(rows);
    await saveArtistCreditEdit(scope, { kind: 'preference', policy: all });
    await saveArtistCreditEdit(scope, { kind: 'correction', track: ambiguous, action: 'save', credits: [lead, guest] });
    const context = await loadArtistAttribution(scope, { events: rows });
    expect(context.policy).toEqual(all);
    expect(context.shares(rows[0]).map((r) => r.label)).toEqual(['A', 'B']);
    const controller = new AbortController();
    const first = await backfillArtistCredits(scope, { signal: controller.signal, onProgress: () => controller.abort() });
    expect([first.done, first.corrected]).toEqual([false, 256]);
    expect((await readArtistBackfill(scope))?.through).toBe(first.through);
    const final = await backfillArtistCredits(scope);
    expect([final.done, final.corrected, final.unresolved]).toEqual([true, 520, 0]);
    expect(await backfillArtistCredits(scope)).toEqual(final);
    expect((await getListeningDailySummaryMap(scope, '2026-11-01', '2026-11-30')).get('2026-11-12')?.topArtist).toBe('A');
    await expect(saveArtistCreditEdit('local_other', { kind: 'preference', policy: split })).rejects.toThrow('profile');
    const revision = context.resolve(rows[0]).correction?.changeId;
    await saveArtistCreditEdit(scope, { kind: 'correction', track: ambiguous, action: 'reset', expectedChangeId: revision });
    const reset = await loadArtistAttribution(scope, { events: rows });
    expect(reset.resolve(rows[0]).resolved.unresolved).toBe(true);
    await saveArtistCreditEdit(scope, { kind: 'correction', track: ambiguous, action: 'undo', expectedChangeId: reset.resolve(rows[0]).correction?.changeId });
    expect((await loadArtistAttribution(scope, { events: rows })).shares(rows[0]).map((r) => r.label)).toEqual(['A', 'B']);
    expect(await offlineMusicDb.listeningEvents.toArray()).toEqual(rows);
    expect(await db.outbox.count()).toBe(0);
  });

  it('measures allocation of a large historical fixture without changing the totals', () => {
    const rows = Array.from({ length: 50_000 }, (_, i) => event(`large-${i}`, { ...collab, id: `song-${i % 5000}` }));
    const run = (policy: ArtistCreditPolicy) => {
      const start = performance.now();
      const context = createArtistAttribution(policy);
      const ranks = buildEntityRankings(rows, scope, 'artist', 'totalListenedSec', { artistAttribution: context });
      return { sum: ranks.reduce((total, row) => total + row.totalListenedSec, 0), ms: performance.now() - start };
    };
    const legacy = run({ mode: 'legacy', allocation: 'full' });
    const equal = run(split);
    expect(legacy.sum).toBe(12_000_000);
    expect(equal.sum).toBe(legacy.sum);
    expect(equal.ms).toBeLessThan(5000);
    console.info(`[50k artist ranking fixture] legacy=${legacy.ms.toFixed(1)}ms equal=${equal.ms.toFixed(1)}ms`);
  });
});
