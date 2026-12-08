/**
 * Personally Verified (owner policy amendment GOV-2026-12-07, maintenance assignment 2.4.1A1-M1).
 *
 * The owner's own record that they tested a release on this device. It is optional and never blocks a check, a download,
 * an installation or a promotion. It is created only by a person: the confirming click must be a trusted browser event,
 * which scripts, automation and synthetic events cannot produce, and there is no link, import or message that creates
 * one. It records the exact version, platform, Android build and artifact identity of this device, never more: marking
 * Android does not verify Windows, and it does not claim that every feature was tested.
 *
 * Records stay in this device's software-update database (softwareUpdate.ts). They are not synced, not in backups, not
 * in diagnostics and never sent anywhere, so the optional notes stay private. Revoking keeps the record and its history.
 */

export type PersonalPlatform = 'android' | 'windows' | 'web';

export interface PersonalVerificationRecord {
  id: string;
  version: string;
  platform: PersonalPlatform;
  /** Android version code of the build that was tested; null elsewhere or when unknown. */
  versionCode: number | null;
  /** SHA-256 of the exact package or program file, when this device knows it. */
  artifactSha256: string | null;
  sourceCommit: string | null;
  releaseTag: string | null;
  /** Describes the device class only (platform, OS level, architecture), never the person or the device name. */
  deviceLabel: string;
  notes: string;
  verifiedAt: string;
  revokedAt: string | null;
  revokeNote: string;
}

export const MAX_PERSONAL_NOTES = 2000;
export const MAX_PERSONAL_RECORDS = 200;

const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,4}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{7,40}$/;
const TAG = /^v\d{1,3}\.\d{1,3}\.\d{1,4}(?:-rc\.\d{1,3})?$/;
const ISO = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

/**
 * True only for a genuine browser event that the browser marks as produced by the user (a real click, tap or key press).
 * Events created or dispatched by scripts are never trusted, and `isTrusted` cannot be redefined on a real event. The
 * brand check refuses imitations (plain objects or objects made from Event.prototype). OS-level input automation is
 * indistinguishable from a person; the developer rules forbid using it to create a record.
 */
export function isTrustedUserAction(event: unknown): boolean {
  if (typeof Event === 'undefined' || !(event instanceof Event)) return false;
  try {
    Event.prototype.composedPath.call(event);
  } catch {
    return false;
  }
  return event.isTrusted === true;
}

/** Private notes: plain text, control characters removed (line breaks kept), bounded. */
export function cleanNotes(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, MAX_PERSONAL_NOTES);
}

/** A stored record, or null when it is not one this version of Planaday wrote. */
export function normalizePersonalRecord(input: unknown): PersonalVerificationRecord | null {
  if (!input || typeof input !== 'object') return null;
  const r = input as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id || r.id.length > 120) return null;
  if (typeof r.version !== 'string' || !VERSION.test(r.version)) return null;
  if (r.platform !== 'android' && r.platform !== 'windows' && r.platform !== 'web') return null;
  if (!ISO(r.verifiedAt)) return null;
  return {
    id: r.id,
    version: r.version,
    platform: r.platform,
    versionCode: typeof r.versionCode === 'number' && Number.isInteger(r.versionCode) && r.versionCode > 0 ? r.versionCode : null,
    artifactSha256: typeof r.artifactSha256 === 'string' && SHA256.test(r.artifactSha256) ? r.artifactSha256 : null,
    sourceCommit: typeof r.sourceCommit === 'string' && COMMIT.test(r.sourceCommit) ? r.sourceCommit : null,
    releaseTag: typeof r.releaseTag === 'string' && TAG.test(r.releaseTag) ? r.releaseTag : null,
    deviceLabel: typeof r.deviceLabel === 'string' ? r.deviceLabel.slice(0, 120) : '',
    notes: cleanNotes(r.notes),
    verifiedAt: r.verifiedAt,
    revokedAt: ISO(r.revokedAt) ? r.revokedAt : null,
    revokeNote: cleanNotes(r.revokeNote),
  };
}

export interface PersonalIdentity {
  version: string;
  platform: PersonalPlatform;
  versionCode: number | null;
  artifactSha256: string | null;
  sourceCommit: string | null;
  releaseTag: string | null;
  deviceLabel: string;
}

export function createPersonalRecord(identity: PersonalIdentity, notes: unknown, now: number): PersonalVerificationRecord {
  if (!VERSION.test(identity.version)) throw new Error('Not a Planaday version.');
  const verifiedAt = new Date(now).toISOString();
  const record = normalizePersonalRecord({
    ...identity,
    id: `${identity.platform}:${identity.version}:${identity.versionCode ?? 0}:${now.toString(36)}`,
    notes: cleanNotes(notes),
    verifiedAt,
    revokedAt: null,
    revokeNote: '',
  });
  if (!record) throw new Error('The verification record is not valid.');
  return record;
}

export function revokePersonalRecord(record: PersonalVerificationRecord, note: unknown, now: number): PersonalVerificationRecord {
  if (record.revokedAt) return record;
  return { ...record, revokedAt: new Date(now).toISOString(), revokeNote: cleanNotes(note) };
}

const versionParts = (v: string) => v.split('.').map(Number);
function compareVersions(a: string, b: string): number {
  const x = versionParts(a);
  const y = versionParts(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The newest version personally verified on this device for one platform, ignoring revoked records. */
export function latestPersonallyVerified(records: readonly PersonalVerificationRecord[], platform: PersonalPlatform): PersonalVerificationRecord | null {
  let best: PersonalVerificationRecord | null = null;
  for (const record of records) {
    if (record.platform !== platform || record.revokedAt) continue;
    if (!best || compareVersions(record.version, best.version) > 0
      || (record.version === best.version && Date.parse(record.verifiedAt) > Date.parse(best.verifiedAt))) best = record;
  }
  return best;
}

/** The active (not revoked) record for one version and platform, if any. */
export function activeRecordFor(records: readonly PersonalVerificationRecord[], version: string, platform: PersonalPlatform): PersonalVerificationRecord | null {
  return records.filter((r) => r.version === version && r.platform === platform && !r.revokedAt)
    .sort((a, b) => Date.parse(b.verifiedAt) - Date.parse(a.verifiedAt))[0] ?? null;
}

/** Newest first, bounded. Revoked records are kept so the history stays complete. */
export function sortPersonalRecords(records: readonly PersonalVerificationRecord[]): PersonalVerificationRecord[] {
  return [...records].sort((a, b) => Date.parse(b.verifiedAt) - Date.parse(a.verifiedAt)).slice(0, MAX_PERSONAL_RECORDS);
}
