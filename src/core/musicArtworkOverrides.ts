// Planaday-Owned Manual Artwork Overrides (Album-Wide & Track-Level)
// - Persisted as canonical `LifeRecord<MusicArtworkOverridePayload>` (`type: 'music_artwork_override'`)
//   in `db.records` with validated, metadata-stripped image bytes stored as immutable 64-char SHA-256 blobs in `db.blobs`.
// - Synchronizes across Android, Windows, and Web via Planaday's existing Docker sync & Prompt 1.5 ACLs
//   (account isolation, profile isolation, workspace ownership, device allowedWorkspaces, blob_record_refs).
// - Supports offline edits (queued in db.outbox), deterministic conflict resolution, and deletion tombstones
//   (`state: 'removed'`, `removedAtMs`) so deleted overrides NEVER resurrect from an offline device.
// - NEVER modifies Navidrome library files, source media storage, embedded audio tags, track IDs, ratings, or history.

import { blobToArrayBuffer, db, getOrInitSettings, storeBlob } from './db';
import { createRecord, updateRecord } from './repository';
import {
  validateAndSanitizeArtwork,
  type ArtworkValidationResult,
  type SupportedArtworkMimeType,
} from './artworkValidation';
import {
  makeManualOverrideRecordId,
  resolveCanonicalAlbumKey,
  resolveCanonicalTrackKey,
} from './musicLibraryIdentity';
import { getLibraryAliases } from './musicLibraryRegistry';
import type { AppSettings, LifeRecord, MusicArtworkOverridePayload } from './types';

export type ManualArtworkOverrideRecord = LifeRecord<MusicArtworkOverridePayload>;

export interface ResolvedManualArtworkOverride {
  recordId: string;
  targetScope: 'album' | 'track';
  targetId: string;
  logicalLibraryId: string;
  profileScope: string;
  blobHash: string;
  mimeType: SupportedArtworkMimeType;
  width: number;
  height: number;
  sizeBytes: number;
  revision: string;
  updatedAt: string;
  overrideChangedAtMs: number;
}

export type ArtworkOverrideSettingsLike = Pick<
  AppSettings,
  'signedInUserId' | 'signedInServerId' | 'activeWorkspaceId' | 'activeProfileId' | 'workspaces'
>;

function isOverrideAuthorizedForAccountAndScope(
  record: LifeRecord,
  settings: ArtworkOverrideSettingsLike | null | undefined,
  profileScope: string,
  logicalLibraryIds?: ReadonlySet<string>
): record is ManualArtworkOverrideRecord {
  if (record.type !== 'music_artwork_override' || record.deletedAt) return false;
  // Manual covers belong strictly to the owning account/profile and never leak via third-party shares
  if (record.sharePermission === 'read' || record.sharePermission === 'edit') return false;
  const activeUserId = settings?.signedInUserId ?? null;
  if (activeUserId && record.ownerUserId && record.ownerUserId !== activeUserId) return false;
  if (!activeUserId && record.ownerUserId && record.ownerUserId !== 'usr_owner') return false;
  if (settings?.workspaces && settings.workspaces.length > 0) {
    const allowedWs = new Set(settings.workspaces.map((w) => w.id));
    if (settings.activeWorkspaceId) allowedWs.add(settings.activeWorkspaceId);
    if (record.workspaceId && !allowedWs.has(record.workspaceId)) return false;
  }
  const payload = record.payload as Partial<MusicArtworkOverridePayload> | undefined;
  if (!payload || typeof payload.logicalLibraryId !== 'string' || typeof payload.targetId !== 'string') return false;
  if (payload.profileScope !== profileScope) return false;
  if (logicalLibraryIds && !logicalLibraryIds.has(payload.logicalLibraryId)) return false;
  return true;
}

/**
 * Prompt 1.7 review (F2): the same library can carry a different logicalLibraryId on another device until the
 * registry links them, so lookups accept every alias of the library and the newest change wins.
 */
async function libraryIdSet(logicalLibraryId: string | undefined, settings: ArtworkOverrideSettingsLike | null): Promise<Set<string> | undefined> {
  if (!logicalLibraryId) return undefined;
  const aliases = await getLibraryAliases(logicalLibraryId, settings as Parameters<typeof getLibraryAliases>[1]).catch(() => [logicalLibraryId]);
  return new Set([logicalLibraryId, ...aliases]);
}

function overrideChangedAt(rec: ManualArtworkOverrideRecord): number {
  return rec.payload.overrideChangedAtMs || Date.parse(rec.updatedAt) || 0;
}

/**
 * Lists all authorized active manual artwork overrides for the current account, profileScope,
 * and optional logicalLibraryId.
 */
export async function listActiveManualArtworkOverrides(
  profileScope: string,
  logicalLibraryId?: string,
  settingsInput?: ArtworkOverrideSettingsLike | null
): Promise<ManualArtworkOverrideRecord[]> {
  const settings = settingsInput ?? (await getOrInitSettings());
  const libraryIds = await libraryIdSet(logicalLibraryId, settings);
  const all = await db.records.where('type').equals('music_artwork_override').toArray();
  // Per target, only the newest change across library aliases counts (a newer removal hides an older cover).
  const newest = new Map<string, ManualArtworkOverrideRecord>();
  for (const rec of all) {
    if (!isOverrideAuthorizedForAccountAndScope(rec, settings, profileScope, libraryIds)) continue;
    const key = `${rec.payload.targetScope}|${rec.payload.targetId}`;
    const prev = newest.get(key);
    if (!prev || overrideChangedAt(rec) > overrideChangedAt(prev)) newest.set(key, rec);
  }
  const out: ManualArtworkOverrideRecord[] = [];
  for (const rec of newest.values()) {
    if (rec.payload.state !== 'active' || !rec.payload.blobHash) continue;
    out.push(rec);
  }
  return out;
}

/**
 * Resolves the highest-precedence active manual artwork override for a track or album.
 * Precedence: explicit track-level override > explicit album-level override.
 */
export async function resolveManualArtworkOverride(input: {
  profileScope: string;
  logicalLibraryId: string;
  trackId?: string | null;
  albumId?: string | null;
  albumName?: string | null;
  albumArtist?: string | null;
  artistName?: string | null;
  year?: number | null;
  settings?: ArtworkOverrideSettingsLike | null;
}): Promise<ResolvedManualArtworkOverride | null> {
  const settings = input.settings ?? (await getOrInitSettings());
  const candidates: Array<{ scope: 'track' | 'album'; targetId: string }> = [];

  const trackKey = resolveCanonicalTrackKey(input.trackId);
  if (trackKey) {
    candidates.push({ scope: 'track', targetId: trackKey });
    if (input.trackId?.trim() && input.trackId.trim() !== trackKey) {
      candidates.push({ scope: 'track', targetId: input.trackId.trim() });
    }
  }

  const albumKey = resolveCanonicalAlbumKey({
    albumId: input.albumId,
    album: input.albumName,
    albumArtist: input.albumArtist,
    artist: input.artistName,
    year: input.year,
  });
  if (albumKey) {
    candidates.push({ scope: 'album', targetId: albumKey });
    if (input.albumId?.trim() && input.albumId.trim() !== albumKey) {
      candidates.push({ scope: 'album', targetId: input.albumId.trim() });
    }
  }

  if (!candidates.length) return null;

  const libraryIds = (await libraryIdSet(input.logicalLibraryId, settings)) ?? new Set([input.logicalLibraryId]);
  // Check deterministic IDs in strict precedence order (track before album). Within one candidate the newest
  // change across library aliases decides, so a removal on another device is respected.

  for (const c of candidates) {
    const ids = [...libraryIds].map((lib) => makeManualOverrideRecordId(input.profileScope, lib, c.scope, c.targetId));
    const found = (await db.records.bulkGet(ids)).filter(
      (rec): rec is ManualArtworkOverrideRecord => Boolean(rec) && isOverrideAuthorizedForAccountAndScope(rec!, settings, input.profileScope, libraryIds)
    );
    if (!found.length) continue;

    const newest = found.reduce((a, b) => (overrideChangedAt(b) > overrideChangedAt(a) ? b : a));
    if (newest.payload.state === 'active' && newest.payload.blobHash) return toResolvedOverride(newest);
  }

  // Fallback scan by payload targetId (covers synced/restored records with non-deterministic historical IDs)
  const all = await listActiveManualArtworkOverrides(input.profileScope, input.logicalLibraryId, settings);
  for (const c of candidates) {
    const hit = all.find((r) => r.payload.targetScope === c.scope && r.payload.targetId === c.targetId);
    if (hit) return toResolvedOverride(hit);
  }
  return null;
}

function toResolvedOverride(rec: ManualArtworkOverrideRecord): ResolvedManualArtworkOverride {
  return {
    recordId: rec.id,
    targetScope: rec.payload.targetScope,
    targetId: rec.payload.targetId,
    logicalLibraryId: rec.payload.logicalLibraryId,
    profileScope: rec.payload.profileScope,
    blobHash: rec.payload.blobHash!,
    mimeType: (rec.payload.mimeType || 'image/jpeg') as SupportedArtworkMimeType,
    width: rec.payload.width || 0,
    height: rec.payload.height || 0,
    sizeBytes: rec.payload.sizeBytes || 0,
    revision: rec.payload.revision,
    updatedAt: rec.updatedAt,
    overrideChangedAtMs: rec.payload.overrideChangedAtMs,
  };
}

/**
 * Checks which tracks in an album currently have explicit active track-level overrides
 * so album-wide override UI can warn the user and preserve them unless explicitly authorized.
 */
export async function getExplicitTrackOverridesForAlbum(input: {
  profileScope: string;
  logicalLibraryId: string;
  trackIds: string[];
  settings?: ArtworkOverrideSettingsLike | null;
}): Promise<Array<{ trackId: string; recordId: string; revision: string }>> {
  if (!input.trackIds.length) return [];
  const settings = input.settings ?? (await getOrInitSettings());
  const all = await listActiveManualArtworkOverrides(input.profileScope, input.logicalLibraryId, settings);
  const trackSet = new Set<string>();
  for (const id of input.trackIds) {
    const key = resolveCanonicalTrackKey(id);
    if (key) trackSet.add(key);
    if (id.trim()) trackSet.add(id.trim());
  }
  const hits: Array<{ trackId: string; recordId: string; revision: string }> = [];
  for (const rec of all) {
    if (rec.payload.targetScope !== 'track') continue;
    if (trackSet.has(rec.payload.targetId)) {
      const rawId = rec.payload.targetId.startsWith('track_id:')
        ? rec.payload.targetId.slice('track_id:'.length)
        : rec.payload.targetId;
      hits.push({ trackId: rawId, recordId: rec.id, revision: rec.payload.revision });
    }
  }
  return hits;
}

/**
 * Reads the verified binary bytes of a manual artwork override from db.blobs.
 */
export async function loadManualOverrideBlobBytes(blobHash: string): Promise<{
  bytes: Uint8Array;
  mimeType: SupportedArtworkMimeType;
} | null> {
  const cleanHash = (blobHash || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanHash)) return null;
  const blobRec = await db.blobs.get(cleanHash);
  if (!blobRec) return null;
  const raw = blobRec.data
    ? await blobToArrayBuffer(blobRec.data)
    : blobRec.blob
      ? await blobToArrayBuffer(blobRec.blob)
      : null;
  if (!raw || raw.byteLength === 0) return null;
  const mime = (blobRec.mimeType || 'image/jpeg').split(';')[0].trim().toLowerCase();
  const safeMime: SupportedArtworkMimeType =
    mime === 'image/png' ? 'image/png' : mime === 'image/webp' ? 'image/webp' : 'image/jpeg';
  return { bytes: new Uint8Array(raw), mimeType: safeMime };
}

export interface SaveManualArtworkOverrideInput {
  fileOrBytes: Blob | ArrayBuffer | Uint8Array;
  fileName?: string;
  profileScope: string;
  logicalLibraryId: string;
  serverId?: string;
  targetScope: 'album' | 'track';
  targetId: string;
  albumId?: string;
  albumName?: string;
  artistName?: string;
  trackTitle?: string;
  /** When targetScope === 'album', explicit track-level overrides are preserved unless this is true. */
  replaceTrackOverrides?: boolean;
  affectedTrackIds?: string[];
  settings?: ArtworkOverrideSettingsLike | null;
  skipBrowserDecode?: boolean;
}

export interface SaveManualArtworkOverrideResult {
  ok: boolean;
  record?: ManualArtworkOverrideRecord;
  blobHash?: string;
  mimeType?: SupportedArtworkMimeType;
  width?: number;
  height?: number;
  sizeBytes?: number;
  sanitizedBytes?: Uint8Array;
  metadataStripped?: boolean;
  replacedTrackOverrideCount?: number;
  error?: string;
  code?: ArtworkValidationResult['code'] | 'INVALID_TARGET';
}

/**
 * Validates and sanitizes a replacement cover image BEFORE modifying any existing valid artwork or override.
 * Stores the image as an immutable SHA-256 blob in `db.blobs` and saves/updates a canonical
 * `music_artwork_override` LifeRecord (automatically queued in `db.outbox` for Docker sync).
 */
export async function saveManualArtworkOverride(
  input: SaveManualArtworkOverrideInput
): Promise<SaveManualArtworkOverrideResult> {
  const rawTarget = (input.targetId || '').trim();
  if (!rawTarget || !input.logicalLibraryId.trim()) {
    return { ok: false, code: 'INVALID_TARGET', error: 'Missing album or track target identity.' };
  }

  // Step 1: Validate & strip sensitive metadata BEFORE touching any existing valid override!
  const validated = await validateAndSanitizeArtwork(input.fileOrBytes, {
    skipBrowserDecode: input.skipBrowserDecode,
  });
  if (!validated.ok || !validated.sanitizedBytes || !validated.mimeType || !validated.sha256) {
    return {
      ok: false,
      code: validated.code,
      error: validated.error || 'Selected image could not be validated.',
    };
  }

  const canonicalTargetId =
    input.targetScope === 'track'
      ? (rawTarget.startsWith('track_id:') ? rawTarget : `track_id:${rawTarget}`)
      : (rawTarget.startsWith('album_id:') || rawTarget.startsWith('album_meta:') ? rawTarget : `album_id:${rawTarget}`);

  // Step 2: Store immutable SHA-256 blob in db.blobs (compatible with Prompt 1.5 server /api/blobs/:hash)
  const cleanBytes = validated.sanitizedBytes;
  const blobAb = cleanBytes.buffer.slice(cleanBytes.byteOffset, cleanBytes.byteOffset + cleanBytes.byteLength) as ArrayBuffer;
  const safeFileName = `cover-${validated.sha256.slice(0, 12)}.${validated.ext ?? 'jpg'}`;
  const storedBlob = await storeBlob(new Blob([blobAb], { type: validated.mimeType }), safeFileName);

  const settings = input.settings ?? (await getOrInitSettings());
  const recordId = makeManualOverrideRecordId(
    input.profileScope,
    input.logicalLibraryId,
    input.targetScope,
    canonicalTargetId
  );
  const nowMs = Date.now();
  const revision = `manual:${nowMs}:${storedBlob.hash.slice(0, 12)}`;

  const payload: MusicArtworkOverridePayload = {
    logicalLibraryId: input.logicalLibraryId,
    serverId: input.serverId,
    profileScope: input.profileScope,
    targetScope: input.targetScope,
    targetId: canonicalTargetId,
    albumId: input.albumId,
    albumName: input.albumName,
    artistName: input.artistName,
    trackTitle: input.trackTitle,
    state: 'active',
    blobHash: storedBlob.hash,
    mimeType: validated.mimeType,
    width: validated.width ?? 0,
    height: validated.height ?? 0,
    sizeBytes: validated.sizeBytes ?? cleanBytes.byteLength,
    revision,
    overrideChangedAtMs: nowMs,
    removedAtMs: null,
    preserveTrackOverrides: input.targetScope === 'album' ? !input.replaceTrackOverrides : undefined,
  };

  const title =
    input.targetScope === 'album'
      ? `Album Cover: ${input.albumName || canonicalTargetId}`
      : `Track Cover: ${input.trackTitle || canonicalTargetId}`;

  const existing = await db.records.get(recordId);
  let savedRecord: ManualArtworkOverrideRecord | null = null;
  if (existing) {
    // Ensure update works even if the user switched workspaces within their own account
    savedRecord = (await updateRecord<MusicArtworkOverridePayload>(
      recordId,
      (cur) => ({
        ...cur,
        title,
        status: 'active',
        deletedAt: null,
        payload,
      }),
      { skipUndo: true }
    )) as ManualArtworkOverrideRecord | null;
    if (!savedRecord) {
      // Fallback if record belonged to another of the user's own workspaces: update workspace to activeWorkspaceId
      const ownerId = settings.signedInUserId ?? undefined;
      if (!existing.sharePermission && (!ownerId || !existing.ownerUserId || existing.ownerUserId === ownerId)) {
        const nowIso = new Date(nowMs).toISOString();
        const nextRec: ManualArtworkOverrideRecord = {
          ...(existing as ManualArtworkOverrideRecord),
          workspaceId: settings.activeWorkspaceId,
          title,
          status: 'active',
          deletedAt: null,
          updatedAt: nowIso,
          rev: existing.rev + 1,
          payload,
        };
        await db.transaction('rw', [db.records, db.outbox], async () => {
          await db.records.put(nextRec);
          await db.outbox.put({
            opId: `op_${nowMs}_${storedBlob.hash.slice(0, 8)}`,
            recordId: nextRec.id,
            operation: 'upsert',
            record: nextRec,
            baseRev: existing.rev,
            createdAt: nowIso,
            attempts: 0,
          });
        });
        savedRecord = nextRec;
      }
    }
  } else {
    savedRecord = await createRecord<MusicArtworkOverridePayload>(
      'music_artwork_override',
      title,
      payload,
      {
        id: recordId,
        workspaceId: settings.activeWorkspaceId,
      },
      { skipUndo: true }
    );
  }

  let replacedTrackOverrideCount = 0;
  if (input.targetScope === 'album' && input.replaceTrackOverrides && input.affectedTrackIds?.length) {
    const trackOverrides = await getExplicitTrackOverridesForAlbum({
      profileScope: input.profileScope,
      logicalLibraryId: input.logicalLibraryId,
      trackIds: input.affectedTrackIds,
      settings,
    });
    for (const ov of trackOverrides) {
      const removed = await removeManualArtworkOverride({
        profileScope: input.profileScope,
        logicalLibraryId: input.logicalLibraryId,
        targetScope: 'track',
        targetId: ov.trackId,
        settings,
      });
      if (removed.ok) replacedTrackOverrideCount++;
    }
  }

  return {
    ok: Boolean(savedRecord),
    record: savedRecord ?? undefined,
    blobHash: storedBlob.hash,
    mimeType: validated.mimeType,
    width: validated.width,
    height: validated.height,
    sizeBytes: validated.sizeBytes,
    sanitizedBytes: cleanBytes,
    metadataStripped: validated.metadataStripped,
    replacedTrackOverrideCount,
  };
}

/**
 * Removes/resets a manual artwork override by writing a deterministic tombstone (`state: 'removed'`, `removedAtMs`)
 * so offline devices syncing stale active edits NEVER silently resurrect a deleted cover.
 */
export async function removeManualArtworkOverride(input: {
  profileScope: string;
  logicalLibraryId: string;
  targetScope: 'album' | 'track';
  targetId: string;
  settings?: ArtworkOverrideSettingsLike | null;
}): Promise<{ ok: boolean; removedBlobHash?: string | null; record?: ManualArtworkOverrideRecord }> {
  const rawTarget = (input.targetId || '').trim();
  if (!rawTarget) return { ok: false };
  const canonicalTargetId =
    input.targetScope === 'track'
      ? (rawTarget.startsWith('track_id:') ? rawTarget : `track_id:${rawTarget}`)
      : (rawTarget.startsWith('album_id:') || rawTarget.startsWith('album_meta:') ? rawTarget : `album_id:${rawTarget}`);

  // Prompt 1.7 review (F2): remove the cover under every alias of the library so it cannot reappear from a
  // record another device wrote before the libraries were linked.
  const settingsForAliases = input.settings ?? (await getOrInitSettings());
  const libraryIds = (await libraryIdSet(input.logicalLibraryId, settingsForAliases)) ?? new Set([input.logicalLibraryId]);
  let primary: { ok: boolean; removedBlobHash?: string | null; record?: ManualArtworkOverrideRecord } = { ok: true, removedBlobHash: null };
  for (const lib of [input.logicalLibraryId, ...[...libraryIds].filter((id) => id !== input.logicalLibraryId)]) {
    const result = await removeOverrideRecord({ ...input, logicalLibraryId: lib }, canonicalTargetId);
    if (lib === input.logicalLibraryId || (!primary.record && result.record)) {
      primary = { ok: primary.ok && result.ok, removedBlobHash: result.removedBlobHash ?? primary.removedBlobHash, record: result.record ?? primary.record };
    } else if (!result.ok) {
      primary = { ...primary, ok: false };
    }
  }
  return primary;
}

async function removeOverrideRecord(
  input: {
    profileScope: string;
    logicalLibraryId: string;
    targetScope: 'album' | 'track';
    settings?: ArtworkOverrideSettingsLike | null;
  },
  canonicalTargetId: string
): Promise<{ ok: boolean; removedBlobHash?: string | null; record?: ManualArtworkOverrideRecord }> {
  const recordId = makeManualOverrideRecordId(
    input.profileScope,
    input.logicalLibraryId,
    input.targetScope,
    canonicalTargetId
  );
  const existing = (await db.records.get(recordId)) as ManualArtworkOverrideRecord | undefined;
  if (!existing || existing.type !== 'music_artwork_override' || existing.payload?.state === 'removed') {
    return { ok: true, removedBlobHash: null };
  }

  const prevHash = existing.payload?.blobHash ?? null;
  const nowMs = Math.max(Date.now(), (existing.payload?.overrideChangedAtMs ?? 0) + 1);
  const nextPayload: MusicArtworkOverridePayload = {
    ...existing.payload,
    state: 'removed',
    blobHash: null,
    mimeType: null,
    width: null,
    height: null,
    sizeBytes: null,
    revision: `removed:${nowMs}`,
    overrideChangedAtMs: nowMs,
    removedAtMs: nowMs,
  };

  let updated = (await updateRecord<MusicArtworkOverridePayload>(
    recordId,
    (cur) => ({
      ...cur,
      status: 'archived',
      deletedAt: null,
      payload: nextPayload,
    }),
    { skipUndo: true }
  )) as ManualArtworkOverrideRecord | null;

  if (!updated) {
    const settings = input.settings ?? (await getOrInitSettings());
    const ownerId = settings.signedInUserId ?? undefined;
    if (!existing.sharePermission && (!ownerId || !existing.ownerUserId || existing.ownerUserId === ownerId)) {
      const nowIso = new Date(nowMs).toISOString();
      const nextRec: ManualArtworkOverrideRecord = {
        ...existing,
        status: 'archived',
        deletedAt: null,
        updatedAt: nowIso,
        rev: existing.rev + 1,
        payload: nextPayload,
      };
      await db.transaction('rw', [db.records, db.outbox], async () => {
        await db.records.put(nextRec);
        await db.outbox.put({
          opId: `op_rm_${nowMs}_${recordId.slice(-8)}`,
          recordId: nextRec.id,
          operation: 'upsert',
          record: nextRec,
          baseRev: existing.rev,
          createdAt: nowIso,
          attempts: 0,
        });
      });
      updated = nextRec;
    }
  }

  return { ok: Boolean(updated), removedBlobHash: prevHash, record: updated ?? undefined };
}

/**
 * Deterministic conflict resolution for `music_artwork_override` records during offline sync.
 * Rules:
 * 1. Compare explicit `overrideChangedAtMs` (falling back to `Date.parse(updatedAt)`).
 * 2. The newer change wins strictly; on exact timestamp tie, `'removed'` wins over `'active'`
 *    (preventing deleted overrides from silently reappearing), and two active edits tie-break
 *    deterministically by lexicographic `(blobHash, revision)` so all devices converge identically.
 * 3. If either copy was soft-deleted (`deletedAt`), an older active copy never resurrects it.
 */
export function mergeMusicArtworkOverrideRecords(
  local: LifeRecord,
  remote: LifeRecord
): { merged: LifeRecord; hasConflict: false } {
  const lp = (local.payload ?? {}) as Partial<MusicArtworkOverridePayload>;
  const rp = (remote.payload ?? {}) as Partial<MusicArtworkOverridePayload>;

  const localTs =
    typeof lp.overrideChangedAtMs === 'number' && Number.isFinite(lp.overrideChangedAtMs)
      ? lp.overrideChangedAtMs
      : Date.parse(local.updatedAt) || 0;
  const remoteTs =
    typeof rp.overrideChangedAtMs === 'number' && Number.isFinite(rp.overrideChangedAtMs)
      ? rp.overrideChangedAtMs
      : Date.parse(remote.updatedAt) || 0;

  const localRemoved = lp.state === 'removed' || Boolean(local.deletedAt);
  const remoteRemoved = rp.state === 'removed' || Boolean(remote.deletedAt);

  let winner: LifeRecord;
  if (remoteTs !== localTs) {
    winner = remoteTs > localTs ? remote : local;
  } else if (localRemoved !== remoteRemoved) {
    // Exact timestamp tie: removal tombstone wins so deleted overrides never silently resurrect
    winner = remoteRemoved ? remote : local;
  } else {
    const lKey = `${String(lp.blobHash || '')}|${String(lp.revision || '')}`;
    const rKey = `${String(rp.blobHash || '')}|${String(rp.revision || '')}`;
    winner = rKey > lKey ? remote : local;
  }

  const winnerPayload = structuredClone((winner.payload ?? {}) as Record<string, unknown>);
  const maxChangedMs = Math.max(localTs, remoteTs);
  winnerPayload.overrideChangedAtMs = maxChangedMs;

  const merged: LifeRecord = {
    ...structuredClone(winner),
    payload: winnerPayload,
    rev: Math.max(local.rev, remote.rev) + 1,
    updatedAt: new Date(Math.max(Date.now(), maxChangedMs)).toISOString(),
  };

  return { merged, hasConflict: false };
}
