import { createId, db, getOrInitSettings } from './db';
import { musicCatalog } from './musicCatalog';
import { getLibraryAliases, getLibraryAliasesSync, resolvePrivateWorkspaceId } from './musicLibraryRegistry';
import { resolveLogicalLibraryId, stableShortHash } from './musicLibraryIdentity';
import { getOfflineProfileScope, offlineMusicDb, type ListeningSessionEvent } from './offlineMusic';
import { createRecord, updateRecord } from './repository';
import type { AppSettings } from './types';
import type { NavidromeTrack } from './navidrome';
import {
  addKnownArtist, allocateArtistCredit, artistNameKey, ARTIST_CREDIT_VERSION, compareArtistCreditChanges,
  encodeArtistCreditPolicy, LEGACY_ARTIST_POLICY, readArtistCreditRecord, resolveArtistCredit,
  type ArtistCredit, type ArtistCreditPolicy, type ArtistCreditRecordPayload, type ArtistCreditSource,
  type ArtistRoleView, type ArtistShare, type ResolvedArtistCredit,
} from './musicArtistCredits';

type CreditTrack = ArtistCreditSource & { serverId: string; id?: string; trackId?: string; logicalLibraryId?: string; imported?: boolean };
type Correction = Extract<ArtistCreditRecordPayload, { kind: 'correction' }>;
type Edit = { kind: 'preference'; policy: ArtistCreditPolicy } |
  { kind: 'correction'; track: CreditTrack; action: 'save' | 'reset' | 'undo'; credits?: ArtistCredit[]; expectedChangeId?: string };

const trackKey = (lib: string, id: string) => JSON.stringify([lib, id]);
const punctuation = /\s+(?:[&+x×/]|and|feat\.?|ft\.?|featuring)\s+|[•·,;]/iu;

async function readCreditRecords(profileScope: string, settings: AppSettings): Promise<ArtistCreditRecordPayload[]> {
  const rows = await db.records.where('type').equals('music_artist_credit').toArray();
  return rows.flatMap((r) => {
    if (r.deletedAt || r.sharePermission === 'read' || r.sharePermission === 'edit' || (r.ownerUserId ?? undefined) !== (settings.signedInUserId ?? undefined) ||
        (settings.signedInUserId && r.workspaceId !== resolvePrivateWorkspaceId(settings))) return [];
    const payload = readArtistCreditRecord(r.payload);
    return payload?.profileScope === profileScope ? [payload] : [];
  });
}

export async function readArtistCreditDefault(profileScope: string, settingsInput?: AppSettings): Promise<ArtistCreditPolicy> {
  const settings = settingsInput ?? await getOrInitSettings();
  const rows = await readCreditRecords(profileScope, settings);
  return rows.filter((r) => r.kind === 'preference').sort(compareArtistCreditChanges).at(-1)?.policy ?? LEGACY_ARTIST_POLICY;
}

function canonicalLibrary(lib: string): string {
  return getLibraryAliasesSync(lib).sort()[0] ?? lib;
}

function libraryResolver(settings: AppSettings): (t: CreditTrack) => string {
  const libraryIds = new Map(settings.musicConfig?.servers.map((s) => [s.id, canonicalLibrary(resolveLogicalLibraryId(s))]));
  return (t) => t.imported ? JSON.stringify(['import', t.serverId]) :
    t.logicalLibraryId ? canonicalLibrary(t.logicalLibraryId) : libraryIds.get(t.serverId) ?? t.serverId;
}

export async function saveArtistCreditEdit(profileScope: string, edit: Edit): Promise<void> {
  const settings = await getOrInitSettings();
  if (profileScope !== getOfflineProfileScope(settings)) throw new Error('The active music profile changed. Reopen the editor.');
  await getLibraryAliases('', settings);
  const records = await readCreditRecords(profileScope, settings);
  let change: ArtistCreditRecordPayload;
  let target: string;
  const stamp = { profileScope, changeId: createId('credit'), changedAt: Date.now() };
  if (edit.kind === 'preference') {
    target = 'preference';
    const prior = records.filter((r) => r.kind === 'preference').sort(compareArtistCreditChanges).at(-1);
    change = { ...stamp, kind: 'preference', policy: edit.policy, changedAt: Math.max(stamp.changedAt, (prior?.changedAt ?? 0) + 1) };
  } else {
    const { track } = edit;
    const trackId = track.trackId ?? track.id;
    // Persist against the durable library ID, including the aliases recognized by the account registry.
    const server = settings.musicConfig?.servers.find((s) => s.id === track.serverId);
    const libraryId = track.imported ? libraryResolver(settings)(track) :
      track.logicalLibraryId || (server ? resolveLogicalLibraryId(server) : track.serverId);
    if (!trackId || !libraryId) throw new Error('This track has no scoped identity.');
    const aliases = getLibraryAliasesSync(libraryId);
    const prior = records.filter((r): r is Correction => r.kind === 'correction' && r.trackId === trackId && aliases.includes(r.libraryId))
      .sort(compareArtistCreditChanges).at(-1);
    if (prior?.changeId !== edit.expectedChangeId) throw new Error('This correction changed. Reopen the editor to review the latest version.');
    const storageLibrary = canonicalLibrary(libraryId);
    target = trackKey(storageLibrary, trackId);
    const credits = edit.action === 'undo' ? prior?.previousCredits ?? null : edit.action === 'reset' ? null : edit.credits ?? null;
    change = { ...stamp, kind: 'correction', libraryId: storageLibrary, trackId, credits,
      previousCredits: prior?.credits ?? null, changedAt: Math.max(stamp.changedAt, (prior?.changedAt ?? 0) + 1) };
  }
  const parsed = readArtistCreditRecord(change);
  if (!parsed) throw new Error('Enter valid artist names and roles.');
  // Store preferences in the form older clients can read (Role-Weighted Credit appears to them as Equal Split).
  const payload = (parsed.kind === 'preference'
    ? { ...parsed, policy: encodeArtistCreditPolicy(parsed.policy) } : parsed) as ArtistCreditRecordPayload;
  const id = `mac_${settings.signedInUserId ?? 'local'}_${stableShortHash(JSON.stringify([profileScope, target]))}`;
  const existing = await db.records.get(id);
  const opts = { skipUndo: true, skipRevision: true, skipOutbox: !settings.signedInUserId };
  const title = edit.kind === 'preference' ? 'Music artist credit default' : 'Music artist credit correction';
  if (existing) {
    if (existing.type !== 'music_artist_credit' || (existing.ownerUserId ?? undefined) !== (settings.signedInUserId ?? undefined) ||
        existing.sharePermission === 'read' || existing.sharePermission === 'edit') {
      throw new Error('The artist credit record belongs to a different account.');
    }
    const updated = await updateRecord<ArtistCreditRecordPayload>(id, (row) => {
      const current = readArtistCreditRecord(row.payload);
      if (current?.profileScope !== profileScope) throw new Error('The active music profile changed.');
      const expected = readArtistCreditRecord(existing.payload);
      if (current.changeId !== expected?.changeId) throw new Error('This artist credit changed. Reopen the editor.');
      return { ...row, payload };
    }, opts);
    if (!updated) throw new Error('The artist credit record is unavailable in this profile.');
  } else {
    await createRecord('music_artist_credit', title, payload, {
      id, workspaceId: resolvePrivateWorkspaceId(settings), ownerProfileId: null,
    }, opts);
  }
}

export function createArtistAttribution(
  policy = LEGACY_ARTIST_POLICY,
  role: ArtistRoleView = 'combined',
  catalog: Iterable<CreditTrack> = [],
  corrections: Correction[] = [],
  libraryFor: (track: CreditTrack) => string = (track) => track.logicalLibraryId ?? track.serverId,
): ArtistAttribution {
  const byTrack = new Map<string, CreditTrack>();
  const namesByLibrary = new Map<string, Map<string, Set<string>>>();
  for (const t of catalog) {
    const lib = libraryFor(t);
    const id = t.trackId ?? t.id;
    if (id) {
      const key = trackKey(lib, id);
      if (!byTrack.get(key)?.artistCredits?.length || t.artistCredits?.length) byTrack.set(key, t);
    }
    let names = namesByLibrary.get(lib);
    if (!names) namesByLibrary.set(lib, names = new Map());
    for (const c of t.artistCredits ?? []) addKnownArtist(names, c.name, c.providerId || '');
    // Legacy artist IDs establish ordinary solo names. Ambiguous punctuation needs structured evidence.
    if (t.artistId && !t.artistCredits?.length && !punctuation.test(t.artist)) addKnownArtist(names, t.artist, t.artistId);
  }
  const correctionByTrack = new Map<string, Correction>();
  for (const correction of corrections) {
    const key = trackKey(canonicalLibrary(correction.libraryId), correction.trackId);
    const prev = correctionByTrack.get(key);
    if (!prev || compareArtistCreditChanges(correction, prev) > 0) correctionByTrack.set(key, correction);
  }
  const cache = new Map<string, ResolvedArtistCredit>();
  const objectCache = new WeakMap<CreditTrack, ReturnType<ArtistAttribution['resolve']>>();
  const get: ArtistAttribution['resolve'] = (track) => {
    const cached = objectCache.get(track);
    if (cached) return cached;
    const lib = libraryFor(track);
    const key = trackKey(lib, track.trackId ?? track.id ?? '');
    const correction = correctionByTrack.get(key);
    const metadata = byTrack.get(key);
    const source = !track.artistCredits?.length && metadata?.artistCredits?.length && !track.imported &&
      artistNameKey(track.artist) === artistNameKey(metadata.artist)
      ? { ...track, artistCredits: metadata.artistCredits, artistCreditDisplay: metadata.artistCreditDisplay }
      : track;
    // Structured event snapshots take precedence over current metadata. Cache older events by their raw credit.
    const cacheKey = source.artistCredits?.length ? '' : JSON.stringify([key, source.artist, source.artistCreditDisplay, source.artistId]);
    let resolved = cacheKey ? cache.get(cacheKey) : undefined;
    if (!resolved) {
      resolved = resolveArtistCredit(source, namesByLibrary.get(lib), correction?.credits ?? undefined);
      if (cacheKey && cache.size < 100_000) cache.set(cacheKey, resolved);
    }
    const value = { lib, resolved, correction };
    objectCache.set(track, value);
    return value;
  };
  const withPolicy = (policy: ArtistCreditPolicy, role: ArtistRoleView = 'combined'): ArtistAttribution => ({
    policy, role, resolve: get, withPolicy,
    shares(track, selection = role) {
      const { lib, resolved } = get(track);
      return allocateArtistCredit(lib, track, resolved, policy, selection);
    },
  });
  return withPolicy(policy, role);
}

export interface ArtistAttribution {
  policy: ArtistCreditPolicy;
  role: ArtistRoleView;
  resolve(track: CreditTrack): { lib: string; resolved: ResolvedArtistCredit; correction?: Correction };
  shares(track: CreditTrack, selection?: ArtistRoleView): ArtistShare[];
  withPolicy(policy: ArtistCreditPolicy, role?: ArtistRoleView): ArtistAttribution;
}

export async function loadArtistAttribution(profileScope: string, options: {
  policy?: ArtistCreditPolicy;
  role?: ArtistRoleView;
  catalog?: NavidromeTrack[];
  events?: ListeningSessionEvent[];
} = {}): Promise<ArtistAttribution> {
  const settings = await getOrInitSettings();
  const [records, downloads] = await Promise.all([
    readCreditRecords(profileScope, settings),
    offlineMusicDb.downloads.where('profileScope').equals(profileScope).toArray(),
    getLibraryAliases('', settings),
  ]);
  const serverIds = new Set((settings.musicConfig?.servers ?? []).map((s) => s.id));
  for (const ev of options.events ?? []) if (!ev.imported) serverIds.add(ev.serverId);
  const catalogs = await Promise.all([...serverIds].map((id) => musicCatalog.loadCatalog(profileScope, id)));
  const policy = options.policy ?? records.filter((r) => r.kind === 'preference').sort(compareArtistCreditChanges).at(-1)?.policy;
  return createArtistAttribution(policy, options.role, [
    ...downloads.map((r) => ({ ...r.track, logicalLibraryId: r.logicalLibraryId })), ...catalogs.flat(), ...(options.catalog ?? []),
  ], records.filter((r): r is Correction => r.kind === 'correction'), libraryResolver(settings));
}

export interface ArtistBackfillProgress {
  version: number;
  through?: string;
  upper?: string;
  resolved: number;
  unresolved: number;
  corrected: number;
  done: boolean;
  error?: string;
}

const backfillKey = (profileScope: string) => `artist-credit-backfill:${profileScope}`;
export async function readArtistBackfill(profileScope: string): Promise<ArtistBackfillProgress | undefined> {
  const row = await offlineMusicDb.musicSyncMeta.get(backfillKey(profileScope));
  return row?.progress as ArtistBackfillProgress | undefined;
}

/** Bounded, resumable audit of derived history credits. Reports always resolve against current metadata. */
export async function backfillArtistCredits(profileScope: string, opts: {
  signal?: AbortSignal; restart?: boolean; onProgress?: (progress: ArtistBackfillProgress) => void;
} = {}): Promise<ArtistBackfillProgress> {
  const id = backfillKey(profileScope);
  const prior = opts.restart ? undefined : await readArtistBackfill(profileScope);
  const progress: ArtistBackfillProgress = prior?.version === ARTIST_CREDIT_VERSION ? { ...prior, error: undefined } :
    { version: ARTIST_CREDIT_VERSION, resolved: 0, unresolved: 0, corrected: 0, done: false };
  const save = async () => {
    await offlineMusicDb.musicSyncMeta.put({ id, progress });
    opts.onProgress?.({ ...progress });
  };
  try {
    const context = await loadArtistAttribution(profileScope);
    progress.upper ??= (await offlineMusicDb.listeningEvents.orderBy(':id').last())?.id;
    while (!progress.done && !opts.signal?.aborted) {
      const query = progress.through ? offlineMusicDb.listeningEvents.where(':id').above(progress.through) :
        offlineMusicDb.listeningEvents.orderBy(':id');
      const rows = await query.until((e) => Boolean(progress.upper && e.id > progress.upper)).limit(256).toArray();
      for (const row of rows) {
        if (row.profileScope !== profileScope) continue;
        const { resolved } = context.resolve(row);
        if (resolved.unresolved) progress.unresolved++;
        else progress.resolved++;
        if (resolved.provenance === 'correction') progress.corrected++;
      }
      progress.through = rows.at(-1)?.id ?? progress.through;
      progress.done = rows.length < 256 || progress.through === progress.upper;
      await save();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } catch {
    progress.error = 'Artist credit history review failed. Resume to retry the last saved page.';
    await save();
  }
  return progress;
}
