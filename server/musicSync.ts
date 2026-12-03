// Prompt 1.8 (MUSIC-SYNC-001): server rules for synchronized music ratings, listening events and the
// logical library registry. Music data travels through the existing /api/sync/push write path (operation
// IDs, revisions and sequence numbers) and is read back through a paged, account-private music pull.
import type { IncomingOp, ServerLifeRecord } from './db.js';

/** High-volume music types: excluded from the general planner pull and served by /api/music/sync/pull. */
export const MUSIC_PULL_RECORD_TYPES = ['music_listen', 'music_rating'] as const;
/** Every account-private music type, including the small library registry that rides the planner pull. */
export const MUSIC_ACCOUNT_RECORD_TYPES = new Set<string>(['music_listen', 'music_rating', 'music_library', 'music_artist_credit']);

const ID_PREFIX: Record<string, string> = {
  music_listen: 'mlis_',
  music_rating: 'mrat_',
  music_library: 'mlib_',
  music_artist_credit: 'mac_',
};

export const MUSIC_SYNC_PROTOCOL = 1;
export const MUSIC_PULL_MAX_LIMIT = 2000;
const MAX_RATING_HISTORY = 100;
const LEGACY_ORIGIN_RE = /^legacy:[a-z0-9_]{1,40}$/;
const EXTERNAL_ORIGIN_RE = /^external:[a-z0-9_]{1,40}$/;

export function isMusicPullRecordType(type: string | undefined): boolean {
  return type === 'music_listen' || type === 'music_rating';
}

function sanitizeScopePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/** Profile scopes are `u_<serverId>_<userId>_<profile>` (see getOfflineProfileScope on the client). */
export function profileScopeBelongsToUser(profileScope: unknown, serverId: string, userId: string): boolean {
  if (typeof profileScope !== 'string' || profileScope.length > 300) return false;
  const prefix = `u_${sanitizeScopePart(serverId)}_${sanitizeScopePart(userId)}_`;
  return profileScope.startsWith(prefix) && profileScope.length > prefix.length;
}

export interface MusicPrincipal {
  userId: string;
  privateWorkspaceId: string;
}

export type MusicOpDecision =
  | { action: 'apply'; op: IncomingOp }
  | { action: 'acknowledge' }
  | { action: 'reject'; status: number; code: string; error: string };

function reject(code: string, error: string, status = 403): MusicOpDecision {
  return { action: 'reject', status, code, error };
}

/**
 * Validates one music operation. The device that uploaded a record is always stamped from the authenticated
 * token. A claimed originating installation is kept only when it is the uploader, a legacy platform bucket, a
 * labelled external source, or another installation of the same account (a restored or re-uploaded event).
 * Anything else is kept as unverified history rather than attributed to a device that never played it.
 */
export function decideMusicOperation(input: {
  op: IncomingOp;
  existing: ServerLifeRecord | null;
  principal: MusicPrincipal | null;
  effectiveDeviceId: string;
  serverId: string;
  accountInstallations: () => Set<string>;
}): MusicOpDecision {
  const { op, existing, principal, effectiveDeviceId } = input;
  const type = op.record?.type ?? existing?.type ?? '';
  if (!MUSIC_ACCOUNT_RECORD_TYPES.has(type)) return { action: 'apply', op };

  if (type === 'music_listen' && op.operation === 'delete') {
    return reject('MUSIC_LISTEN_IMMUTABLE', 'Listening events are immutable and cannot be deleted through sync.', 400);
  }
  if (type === 'music_artist_credit' && (!principal || op.operation === 'delete' || op.record?.deletedAt)) {
    return reject('MUSIC_CREDIT_FORBIDDEN', 'Artist credit changes require a signed-in account and a versioned update.');
  }
  if (!op.record) return { action: 'apply', op };
  if (existing && existing.type !== type) {
    return reject('MUSIC_RECORD_FORBIDDEN', 'A music record cannot change type.');
  }

  if (principal) {
    if (op.record.workspaceId !== principal.privateWorkspaceId) {
      return reject('MUSIC_WORKSPACE_FORBIDDEN', 'Music history and ratings belong to the account private workspace.');
    }
    const prefix = `${ID_PREFIX[type]}${principal.userId}_`;
    if (!op.record.id.startsWith(prefix)) {
      return reject('MUSIC_RECORD_FORBIDDEN', 'Music record identifiers must belong to the signed-in account.');
    }
    const payload = (op.record.payload ?? {}) as Record<string, unknown>;
    if (type !== 'music_library' && !profileScopeBelongsToUser(payload.profileScope, input.serverId, principal.userId)) {
      return reject('MUSIC_PROFILE_FORBIDDEN', 'Music records must use a profile of the signed-in account.');
    }
  }

  // Exactly-once listening events: a retried or re-uploaded event is acknowledged without a second write.
  if (type === 'music_listen' && existing) return { action: 'acknowledge' };

  const payload = { ...((op.record.payload ?? {}) as Record<string, unknown>) };
  let installations: Set<string> | null = null;
  const knownInstallation = (id: unknown): boolean => {
    if (typeof id !== 'string' || !id) return false;
    if (id === effectiveDeviceId) return true;
    if (!principal) return true;
    installations ??= input.accountInstallations();
    return installations.has(id);
  };

  if (type === 'music_listen') {
    payload.uploadedByDeviceId = effectiveDeviceId;
    const origin = payload.originDeviceId;
    const attribution = payload.attribution;
    if (attribution === 'installation' && origin === effectiveDeviceId) {
      // Recorded and uploaded by the same authenticated installation.
    } else if ((attribution === 'installation' || attribution === 'restored') && knownInstallation(origin)) {
      payload.attribution = origin === effectiveDeviceId ? 'installation' : 'restored';
    } else if (attribution === 'legacy_platform' && typeof origin === 'string' && LEGACY_ORIGIN_RE.test(origin)) {
      // Platform-only history recorded before installation IDs existed.
    } else if (attribution === 'imported' && typeof origin === 'string' && EXTERNAL_ORIGIN_RE.test(origin)) {
      // Labelled external import, never attributed to a device.
    } else {
      payload.attribution = 'unverified';
      payload.originDeviceId = 'unverified';
    }
  }

  if (type === 'music_artist_credit') {
    const previous = existing?.payload as Record<string, unknown> | undefined;
    const policy = payload.policy as Record<string, unknown> | undefined;
    // Role-Weighted Credit (5.0.21) is stored as Equal Split plus an optional weighting marker for older clients.
    const preference = payload.kind === 'preference' && policy &&
      ['legacy', 'all', 'main', 'separate'].includes(String(policy.mode)) && ['full', 'equal'].includes(String(policy.allocation)) &&
      (policy.weighting === undefined || (policy.allocation === 'equal' && typeof policy.weighting === 'string' && /^[a-z0-9_]{1,40}$/.test(policy.weighting)));
    const creditList = (value: unknown) => value === null || (Array.isArray(value) && value.length > 0 && value.length <= 64 &&
      value.every((c) => c && typeof c.name === 'string' && c.name.trim() && c.name.length <= 300 &&
        ['lead', 'co_primary', 'featured', 'unknown'].includes(c.role)));
    const validId = (value: unknown) => typeof value === 'string' && value.trim() && value.length <= 300;
    const correction = payload.kind === 'correction' && validId(payload.libraryId) && validId(payload.trackId) &&
      creditList(payload.credits) && creditList(payload.previousCredits);
    if ((!preference && !correction) || !Number.isSafeInteger(payload.changedAt) || Number(payload.changedAt) < 0 ||
        !validId(payload.changeId) || (previous && ['kind', 'profileScope', 'libraryId', 'trackId'].some((field) => payload[field] !== previous[field]))) {
      return reject('MUSIC_CREDIT_INVALID', 'Invalid artist credit preference or track correction.', 400);
    }
  }

  if (type === 'music_rating') {
    const scope = payload.scope;
    if (scope !== 'shared' && scope !== 'device') {
      return reject('MUSIC_RATING_INVALID', 'Rating scope must be shared or device.', 400);
    }
    if (scope === 'device') {
      const owner = existing ? (existing.payload as Record<string, unknown> | undefined)?.scopeDeviceId : payload.scopeDeviceId;
      if (payload.scopeDeviceId !== effectiveDeviceId || owner !== effectiveDeviceId) {
        return reject('MUSIC_ATTRIBUTION_FORBIDDEN', 'Only the installation itself can change its device-specific rating.');
      }
    }
    const half = payload.halfStars;
    if (half !== null && (typeof half !== 'number' || !Number.isInteger(half) || half < 0 || half > 20)) {
      return reject('MUSIC_RATING_INVALID', 'Ratings use exact half-star units from 0 to 20.', 400);
    }
    if (!knownInstallation(payload.changedByDeviceId) && !LEGACY_ORIGIN_RE.test(String(payload.changedByDeviceId ?? ''))) {
      payload.changedByDeviceId = 'unverified';
    }
    if (Array.isArray(payload.history)) {
      payload.history = payload.history.slice(-MAX_RATING_HISTORY).map((entry) => {
        if (!entry || typeof entry !== 'object') return entry;
        const item = { ...(entry as Record<string, unknown>) };
        if (!knownInstallation(item.deviceId) && !LEGACY_ORIGIN_RE.test(String(item.deviceId ?? ''))) item.deviceId = 'unverified';
        return item;
      });
    }
  }

  return { action: 'apply', op: { ...op, record: { ...op.record, payload } } };
}
