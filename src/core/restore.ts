// Prompt 1.6 (AUDIT-019 / S01.04): safe, granular, staged restore.
//
// prepareBackupRestore()  parses and validates a backup in memory and compares it with this device. It never writes.
// applyBackupRestore()    checks storage, verifies connection changes, writes one atomic IndexedDB transaction with a
//                         checkpoint of everything it replaces, then reads the result back and reports.
// undoLastRestore()       puts replaced records back and moves added records to Trash through the normal save paths.
//
// Connections, integrations, notifications, credentials, device identity and sync state are preserved by default.
// Reports contain counts, category names, record ids and settings key names only, never settings values.
import { strFromU8, unzipSync } from 'fflate';
import Dexie from 'dexie';
import { quietRestoredAlarm } from './alarmSchedule';
import { alarmRecoveryReceiptId, quietAlarmForReview } from './alarmRecovery';
import { recordRenderIssue } from './recordValidation';
import { PLANADAY_RELEASE } from './releaseInfo';
import { compareArtistCreditChanges, encodeArtistCreditPolicy, LEGACY_ARTIST_POLICY, readArtistCreditRecord } from './musicArtistCredits';
import {
  buildRestoredStopwatchDoc,
  reconcileNativeStateAfterRestore,
  sanitizeRestoredTimerRecord,
  validateNativeStateBackup,
  type NativeStateRestoreOutcome,
  type PersistedStopwatchDoc,
  type ValidatedNativeState,
} from './nativeStateBackup';
import {
  blobToArrayBuffer,
  createDefaultSettings,
  createId,
  db,
  getOrInitSettings,
  legacyBlobHash,
  mergeSettingsObject,
  saveDevicePrefs,
  sha256Hex,
} from './db';
import {
  CREDENTIAL_FIELD_LABELS,
  NEVER_RESTORED,
  DATA_RESTORE_CATEGORIES,
  RESTORE_CATEGORIES,
  SETTINGS_KEY_CLASS,
  isKnownSettingsKey,
  type RestoreCategory,
  type SettingsRestoreCategory,
} from './restorePolicy';
import { extractReferencedBlobHashes } from './sync';
import type { persistedTimeState } from './stopwatchService';
import type { AppSettings, BlobRecord, LifeRecord, OutboxOp, RecordType, RevisionRecord, SyncConflict, TimeLedgerEntry } from './types';
import type { MusicBackupPreview, MusicRestoreResult, ValidatedMusicBackup } from './musicBackup';
import { beginBackupRestore } from './restoreActivity';

export type { RestoreCategory } from './restorePolicy';
export type RestoreMergeMode = 'merge' | 'skip-existing' | 'replace';

export const RESTORE_LIMITS = Object.freeze({
  maxArchiveBytes: 1024 * 1024 * 1024,
  maxExpandedBytes: 1024 * 1024 * 1024,
  maxZipEntries: 200_000,
  maxEntryBytes: 512 * 1024 * 1024,
  /** Declared expansion ratio above which a large ZIP entry is treated as a decompression bomb. */
  maxCompressionRatio: 250,
  maxRecords: 250_000,
  maxRecordBytes: 4 * 1024 * 1024,
  maxRevisions: 500_000,
  maxLedgerEntries: 500_000,
  maxOutboxOps: 100_000,
  maxIssuesReported: 50,
});

const SUPPORTED_FORMAT = 'dayplana-backup-v2';
const SUPPORTED_MANIFEST_VERSION = 3;
const RESTORE_CHECKPOINT_ID = 'restore-checkpoint-v1';
const RESTORE_JOURNAL_ID = 'restore-journal-v1';
const DEVICE_STOPWATCH_ID = 'device-stopwatches';
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_ID_RE = /^[^\u0000-\u001f\u007f]{1,200}$/;
const VALID_WORKSPACE_ID_RE = /^[a-zA-Z0-9._:-]{1,120}$/;
const VALID_TYPE_RE = /^[a-z0-9_.-]{1,80}$/i;
const BLOB_HASH_RE = /^[a-f0-9]{16,64}$/i;
const ZIP_BLOB_ENTRY_RE = /^blobs\/([a-f0-9]{16,64})$/i;
/** Active or executable content is restored as an inert download so it can never run inside Planaday. */
const ACTIVE_CONTENT_MIME = new Set([
  'text/html', 'application/xhtml+xml', 'application/javascript', 'text/javascript', 'application/ecmascript',
  'application/x-msdownload', 'application/x-msdos-program', 'application/x-msi', 'application/x-sh',
  'application/x-bat', 'application/hta', 'application/java-archive', 'application/vnd.android.package-archive',
  'application/x-executable', 'application/x-elf', 'application/x-mach-binary',
]);
const ACTIVE_CONTENT_EXT_RE = /\.(?:exe|dll|com|bat|cmd|msi|ps1|vbs|vbe|js|mjs|jse|wsf|hta|scr|jar|apk|sh|html?|xhtml)$/i;

const KNOWN_RECORD_TYPES: Record<RecordType, true> = {
  task: true, chore: true, habit: true, goal: true, routine: true, event: true, timeblock: true, note: true,
  notebook: true, thought: true, diary: true, life_event: true, countdown: true, alarm: true, timer: true,
  interval_preset: true, recipe: true, pantry_lot: true, pantry_zone: true, room: true, meal_plan: true, food_log: true,
  grocery_item: true, person: true, household_member: true, medication: true, workout: true, wellness_log: true,
  bill: true, budget_envelope: true, expense: true, warranty: true, wishlist_item: true, review_card: true,
  media_item: true, hobby_project: true, trip: true, packing_template: true, party: true, gift: true,
  home_asset: true, vehicle: true, pet_plant: true, storage_item: true, custom_space: true, decor_item: true,
  custom_sticker: true, automation_rule: true, spread_template: true, saved_view: true, period_reflection: true,
  triage_item: true, context_mode: true, quick_capture: true, planner_book: true, planner_page: true,
  lab_sample: true, lab_subcontract: true, lab_inventory: true, lab_order: true, lab_budget: true,
  lab_price_entry: true, lab_price_template: true, lab_research: true, lab_email_draft: true, lab_task: true,
  lab_meeting: true, lab_calibration: true, lab_wet_nir: true, lab_work_hour: true, lab_qms_item: true,
  calc_saved: true, spreadsheet: true, presentation: true, project: true, custom_schema: true,
  custom_entity: true, game_project: true, game_entity: true, book_project: true, book_chapter: true,
  book_entity: true, kanban_board: true, kanban_card: true, whiteboard: true, code_project: true, code_snippet: true,
  photo_asset: true, pdf_doc: true, scanned_doc: true, file_folder: true, receipt: true, product_catalog: true,
  product_alias: true, shopping_session: true, music_artwork_override: true, music_library: true, music_artist_credit: true,
  // Listening events and ratings live in the music database and restore through the music_data category.
  music_listen: true, music_rating: true,
};

export class RestoreError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'RestoreError';
  }
}

export interface RestoreIssue {
  kind: 'record' | 'revision' | 'timeLedger' | 'attachment' | 'setting' | 'archive' | 'outbox' | 'nativeState';
  /** Record id, settings key name, or archive entry name. Never a settings value. */
  ref?: string;
  reason: string;
}

export interface OutboxBackupPreview {
  total: number;
  valid: number;
  newToQueue: number;
  alreadyQueued: number;
  staleOrSuperseded: number;
  conflicting: number;
  unauthorized: number;
  missingAttachmentDeps: number;
  missingAttachmentHashes: string[];
  originServerId: string | null;
  originUserId: string | null;
  serverMismatch: boolean;
}

export interface OutboxRestoreResult {
  awaitingAlarmReview?: number;
  restored: number;
  alreadyQueued: number;
  skippedStale: number;
  skippedUnauthorized: number;
  conflictsRecorded: number;
  missingAttachmentDeps: number;
  awaitingServerConfirmation: number;
}

export interface NativeStateBackupPreview {
  stopwatchCount: number;
  runningStopwatchCount: number;
  lapCount: number;
  pinnedZoneCount: number;
  activeTimersInBackup: number;
  pausedTimersInBackup: number;
  expiredTimersOnThisDevice: number;
  alarmsInBackup: number;
  customSoundBlobCount: number;
  missingCustomSoundBlobCount: number;
  clockSkewDetected: boolean;
}

export interface RestoreRecoveryJournal {
  id: typeof RESTORE_JOURNAL_ID;
  restoreId: string;
  startedAt: string;
  updatedAt: string;
  phase: 'planner_commit' | 'music_merge' | 'native_reconcile' | 'verify' | 'completed' | 'failed';
  mode: RestoreMergeMode;
  categories: RestoreCategory[];
  checkpointCreatedAt: string | null;
  completedSteps: string[];
  lastError?: string | null;
}

export interface BackupVerificationResult {
  ok: boolean;
  verifiedAt: string;
  fileKind: 'zip' | 'json';
  formatVersion: string;
  manifestVersion: number | null;
  appVersion: string | null;
  schemaVersion: number | null;
  dataDigestVerified: boolean;
  attachmentsVerified: number;
  missingAttachments: number;
  invalidAttachments: number;
  recordCount: number;
  outboxOpCount: number;
  nativeStateIncluded: boolean;
  warnings: string[];
  problems: string[];
}

export interface BackupPreview {
  fileKind: 'zip' | 'json';
  formatVersion: string;
  manifestVersion: number | null;
  createdAt: string | null;
  appVersion: string | null;
  schemaVersion: number | null;
  platform: string | null;
  integrity: {
    manifestPresent: boolean;
    dataDigestVerified: boolean;
    legacyDigest: boolean;
    attachmentsVerified: number;
  };
  records: {
    total: number;
    valid: number;
    byType: Record<string, number>;
    newOnThisDevice: number;
    newerInBackup: number;
    newerOnThisDevice: number;
    identical: number;
    conflicting: number;
    deletedInBackup: number;
    alarmsKeptOff: number;
    duplicateIds: number;
    unknownWorkspace: number;
    ownedByOtherAccounts: number;
    /** Links whose target is neither in the backup nor on this device. */
    brokenLinks: number;
    /** Records that reference an attachment missing from, or damaged in, the backup. */
    referencesMissingAttachments: number;
  };
  revisions: { total: number; valid: number; newOnThisDevice: number };
  timeLedger: { total: number; valid: number; newOnThisDevice: number };
  attachments: {
    listed: number;
    included: number;
    bytes: number;
    alreadyOnThisDevice: number;
    missing: number;
    missingIds: string[];
    invalid: number;
    inertContent: number;
  };
  musicArtwork: {
    overrides: number;
    activeOverrides: number;
    removedOverrides: number;
    assetsIncluded: number;
    assetsBytes: number;
  };
  /** Prompt 1.8: music history and ratings in the backup (null when the backup has none). */
  musicData: MusicBackupPreview | null;
  /** Prompt 1.12: pending offline synchronization operations in the backup (null when absent). */
  outbox: OutboxBackupPreview | null;
  /** Prompt 1.12: logical native stopwatch, timer and alarm state in the backup (null when absent). */
  nativeState: NativeStateBackupPreview | null;
  /** Prompt 1.12: explicit exclusions reported by the backup manifest (when present). */
  exclusions: string[];
  settings: Array<{ id: SettingsRestoreCategory; keysInBackup: number; keysDiffering: number }>;
  categories: Array<{ id: RestoreCategory; label: string; description: string; defaultSelected: boolean; sensitive: boolean; available: boolean }>;
  neverRestored: typeof NEVER_RESTORED;
  credentials: { includedInBackup: boolean; fieldsFound: string[]; willBeRestored: false };
  estimatedBytes: number;
  storage: { availableBytes: number | null; sufficient: boolean | null };
  accountMismatch: boolean;
  newerThanThisApp: boolean;
  unsupported: string[];
  warnings: string[];
  invalidEntries: RestoreIssue[];
  invalidEntryCount: number;
  canRestore: boolean;
  blockingReason: string | null;
}

interface StagedAttachment {
  hash: string;
  mimeType: string;
  name: string;
  size: number;
  createdAt: string;
  data: ArrayBuffer;
}

interface StagedBackup {
  records: LifeRecord[];
  revisions: RevisionRecord[];
  timeLedger: TimeLedgerEntry[];
  settings: Partial<AppSettings>;
  attachments: StagedAttachment[];
  dataBytes: number;
  music: ValidatedMusicBackup | null;
  outboxOps: OutboxOp[];
  outboxOriginServerId: string | null;
  outboxOriginUserId: string | null;
  nativeState: ValidatedNativeState | null;
  targetServerId?: string;
  targetUserId?: string;
}

export interface PreparedRestore {
  preview: BackupPreview;
  /** @internal validated, in-memory data. Never persisted. */
  readonly staged: StagedBackup;
}

export interface RestoreSelection {
  categories?: RestoreCategory[];
  mode?: RestoreMergeMode;
  /** Legacy option: also queue every written record for upload. Reconciliation already covers this. */
  queueForSyncReconcile?: boolean;
  fetchImpl?: typeof fetch;
}

export interface RestoreReport {
  ok: boolean;
  mode: RestoreMergeMode;
  startedAt: string;
  finishedAt: string;
  categoriesRestored: RestoreCategory[];
  categoriesSkipped: Array<{ id: RestoreCategory; reason: string }>;
  records: { added: number; updated: number; replaced: number; keptNewerOnDevice: number; unchanged: number; conflictsKeptLocal: number; alarmsKeptOff: number; unauthorized: number };
  revisionsAdded: number;
  timeLedgerAdded: number;
  attachments: { added: number; alreadyPresent: number; missing: number; invalid: number; inertContent: number };
  /** Prompt 1.8: music history and ratings merged by this restore (null when not restored). */
  musicData: MusicRestoreResult | null;
  /** Prompt 1.12: portable pending outbox operations merged by this restore (null when not restored). */
  outbox: OutboxRestoreResult | null;
  /** Prompt 1.12: logical native state reconciliation outcome (null when not run). */
  nativeState: NativeStateRestoreOutcome | null;
  settingsKeysChanged: string[];
  credentials: string;
  connection: string;
  invalidEntryCount: number;
  invalidEntries: RestoreIssue[];
  warnings: string[];
  verified: boolean;
  verificationProblems: string[];
  checkpointCreatedAt: string | null;
}

interface RestoreCheckpoint {
  id: typeof RESTORE_CHECKPOINT_ID;
  createdAt: string;
  appVersion: string;
  /** Previous versions of records the restore overwrote, with the revision the restore wrote. */
  replacedRecords: Array<{ previous: LifeRecord; restoredRev: number; expectedStamp?: string }>;
  /** Ids and restored revisions of records the restore added. */
  addedRecords: Array<{ id: string; rev: number; expectedStamp?: string }>;
  /** Prompt 1.12: outbox opIds added during restore (for clean undo). */
  addedOutboxOpIds?: string[];
  /** Prompt 1.12: previous device-stopwatches state before restore (for clean undo). */
  previousStopwatches?: PersistedStopwatchDoc | null;
  /** Previous values of non-secret settings keys the restore changed. */
  previousSettings: Partial<AppSettings>;
  restoredSettings: Partial<AppSettings>;
}

// ---------------------------------------------------------------- parsing

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** JSON.parse that drops prototype-polluting keys at every depth and reports how many it removed. */
export function parseUntrustedJson(text: string): { value: unknown; removedKeys: number } {
  let removedKeys = 0;
  let value: unknown;
  try {
    value = JSON.parse(text, (key, val) => {
      if (DANGEROUS_KEYS.has(key)) {
        removedKeys++;
        return undefined;
      }
      return val;
    });
  } catch {
    throw new RestoreError('The backup data is not valid JSON.', 'INVALID_JSON');
  }
  return { value, removedKeys };
}

function isValidTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value));
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(n => Number.parseInt(n, 10));
  const pb = b.split(/[.-]/).map(n => Number.parseInt(n, 10));
  for (let i = 0; i < 3; i++) {
    const x = Number.isFinite(pa[i]) ? pa[i] : 0;
    const y = Number.isFinite(pb[i]) ? pb[i] : 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function safeRef(value: unknown): string | undefined {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 80) : undefined;
}

function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
}

/**
 * Scan raw ZIP Central Directory headers before unzipSync because fflate merges duplicate entry names
 * silently. Rejects any ZIP containing duplicate paths (Section 12 archive integrity protection).
 */
function scanZipDuplicateEntries(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = bytes.byteLength;
  const minEocd = Math.max(0, len - 65_557);
  let eocdOffset = -1;
  for (let i = len - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  const seen = new Set<string>();
  const checkName = (rawName: string) => {
    const normalized = rawName.replace(/\\/g, '/').replace(/^\.\//, '');
    const key = (normalized === 'dayplana-data.json' || normalized === 'manifest.json')
      ? normalized.toLowerCase()
      : normalized;
    if (seen.has(key)) {
      throw new RestoreError(`The backup ZIP contains a duplicate archive entry (${safeRef(rawName) ?? 'entry'}) and was rejected.`, 'DUPLICATE_ZIP_ENTRY');
    }
    seen.add(key);
  };

  if (eocdOffset >= 0) {
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    if (cdOffset !== 0xffffffff && cdSize !== 0xffffffff && cdOffset + cdSize <= len) {
      let pos = cdOffset;
      const end = cdOffset + cdSize;
      let count = 0;
      while (pos + 46 <= end) {
        if (view.getUint32(pos, true) !== 0x02014b50) break;
        count++;
        if (count > RESTORE_LIMITS.maxZipEntries) {
          throw new RestoreError('The backup contains too many files.', 'TOO_MANY_ENTRIES');
        }
        const nameLen = view.getUint16(pos + 28, true);
        const extraLen = view.getUint16(pos + 30, true);
        const commentLen = view.getUint16(pos + 32, true);
        if (pos + 46 + nameLen > end) break;
        const name = strFromU8(bytes.subarray(pos + 46, pos + 46 + nameLen));
        checkName(name);
        pos += 46 + nameLen + extraLen + commentLen;
      }
      return;
    }
  }
}

function describeZipEntryName(name: string): string {
  if (/(^|[\\/])\.\.([\\/]|$)/.test(name)) return 'path traversal';
  if (/^[\\/]/.test(name) || /^[a-z]:/i.test(name)) return 'absolute path';
  if (/[\\]/.test(name) || /[\u0000-\u001f]/.test(name)) return 'unsafe path characters';
  return 'unexpected file';
}

interface ParsedArchive {
  fileKind: 'zip' | 'json';
  dataText: string;
  dataBytes: number;
  manifest: Record<string, unknown> | null;
  dataDigestVerified: boolean;
  legacyDigest: boolean;
  zipBlobs: Map<string, Uint8Array>;
  archiveIssues: RestoreIssue[];
  removedKeys: number;
}

async function readArchive(file: Blob, maxExpandedBytes: number): Promise<ParsedArchive> {
  if (!Number.isFinite(maxExpandedBytes) || maxExpandedBytes <= 0) throw new RestoreError('Invalid backup expansion limit.', 'INVALID_LIMIT');
  if (file.size > RESTORE_LIMITS.maxArchiveBytes) {
    throw new RestoreError('The backup file is larger than this device can restore safely.', 'ARCHIVE_TOO_LARGE');
  }
  const bytes = new Uint8Array(await blobToArrayBuffer(file));
  const archiveIssues: RestoreIssue[] = [];
  if (!isZip(bytes)) {
    return {
      fileKind: 'json', dataText: strFromU8(bytes), dataBytes: bytes.byteLength, manifest: null,
      dataDigestVerified: false, legacyDigest: false, zipBlobs: new Map(), archiveIssues, removedKeys: 0,
    };
  }

  scanZipDuplicateEntries(bytes);

  let entries = 0;
  let declaredBytes = 0;
  let extracted: Record<string, Uint8Array>;
  try {
    extracted = unzipSync(bytes, {
      filter: file => {
        entries++;
        if (entries > RESTORE_LIMITS.maxZipEntries) {
          throw new RestoreError('The backup contains too many files.', 'TOO_MANY_ENTRIES');
        }
        const wanted = file.name === 'dayplana-data.json' || file.name === 'manifest.json' || ZIP_BLOB_ENTRY_RE.test(file.name);
        if (!wanted) {
          if (!file.name.endsWith('/')) archiveIssues.push({ kind: 'archive', ref: safeRef(file.name), reason: `Ignored ${describeZipEntryName(file.name)}` });
          return false;
        }
        if (file.originalSize > RESTORE_LIMITS.maxEntryBytes) {
          throw new RestoreError('A file inside the backup is larger than the restore limit.', 'ENTRY_TOO_LARGE');
        }
        if (file.originalSize > 1024 * 1024 && file.size > 0 && file.originalSize / file.size > RESTORE_LIMITS.maxCompressionRatio) {
          throw new RestoreError('The backup looks like a decompression bomb and was not opened.', 'DECOMPRESSION_BOMB');
        }
        declaredBytes += file.originalSize;
        if (declaredBytes > maxExpandedBytes) {
          throw new RestoreError('Backup exceeds the configured expanded-size safety limit.', 'EXPANDED_TOO_LARGE');
        }
        return true;
      },
    });
  } catch (error) {
    if (error instanceof RestoreError) throw error;
    throw new RestoreError('The backup ZIP is damaged and could not be opened.', 'INVALID_ZIP');
  }
  let actualBytes = 0;
  for (const value of Object.values(extracted)) actualBytes += value.byteLength;
  if (actualBytes > maxExpandedBytes) {
    throw new RestoreError('Backup exceeds the configured expanded-size safety limit.', 'EXPANDED_TOO_LARGE');
  }

  const data = extracted['dayplana-data.json'];
  if (!data) throw new RestoreError('Backup ZIP is missing dayplana-data.json', 'MISSING_DATA');
  let manifest: Record<string, unknown> | null = null;
  let removedKeys = 0;
  let dataDigestVerified = false;
  let legacyDigest = false;
  if (extracted['manifest.json']) {
    const parsed = parseUntrustedJson(strFromU8(extracted['manifest.json']));
    removedKeys += parsed.removedKeys;
    if (!isPlainObject(parsed.value)) throw new RestoreError('The backup manifest is not valid.', 'INVALID_MANIFEST');
    manifest = parsed.value;
    const version = manifest.formatVersion;
    if (typeof version === 'number' && version > SUPPORTED_MANIFEST_VERSION) {
      throw new RestoreError(`This backup uses format ${version}, which needs a newer version of Planaday.`, 'FUTURE_FORMAT');
    }
    const expected = typeof manifest.dataSha256 === 'string' ? manifest.dataSha256.toLowerCase() : '';
    const dataBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    if (expected.length === 64 && (await sha256Hex(dataBuffer)) === expected) dataDigestVerified = true;
    else if (expected && expected === legacyBlobHash(dataBuffer)) legacyDigest = true;
    else throw new RestoreError('Backup integrity check failed: dayplana-data.json SHA-256 mismatch.', 'DATA_DIGEST_MISMATCH');
  }
  const zipBlobs = new Map<string, Uint8Array>();
  for (const [name, value] of Object.entries(extracted)) {
    const match = ZIP_BLOB_ENTRY_RE.exec(name);
    if (match) zipBlobs.set(match[1].toLowerCase(), value);
  }
  return {
    fileKind: 'zip', dataText: strFromU8(data), dataBytes: data.byteLength, manifest, dataDigestVerified,
    legacyDigest, zipBlobs, archiveIssues, removedKeys,
  };
}

// ---------------------------------------------------------------- validation

function validateRecord(raw: unknown): { record?: LifeRecord; reason?: string; unsupported?: string } {
  if (!isPlainObject(raw)) return { reason: 'Entry is not an object' };
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!VALID_ID_RE.test(id) || id.trim() !== id) return { reason: 'Invalid record id' };
  const type = typeof raw.type === 'string' ? raw.type : '';
  if (!VALID_TYPE_RE.test(type)) return { reason: 'Invalid record type' };
  if (!Object.prototype.hasOwnProperty.call(KNOWN_RECORD_TYPES, type)) return { unsupported: type };
  // Music history and ratings never enter the planner database; they restore through the music_data category.
  if (type === 'music_listen' || type === 'music_rating') return { unsupported: type };
  if (typeof raw.workspaceId !== 'string' || !VALID_WORKSPACE_ID_RE.test(raw.workspaceId)) return { reason: 'Invalid workspace' };
  if (typeof raw.title !== 'string' || raw.title.length > 20_000) return { reason: 'Invalid title' };
  if (typeof raw.status !== 'string' || !raw.status.trim() || raw.status.length > 64) return { reason: 'Invalid status' };
  if (typeof raw.rev !== 'number' || !Number.isInteger(raw.rev) || raw.rev < 0) return { reason: 'Invalid revision number' };
  if (!isValidTimestamp(raw.createdAt) || !isValidTimestamp(raw.updatedAt)) return { reason: 'Invalid timestamp' };
  if (raw.deletedAt !== null && raw.deletedAt !== undefined && !isValidTimestamp(raw.deletedAt)) return { reason: 'Invalid deletion timestamp' };
  if (!isPlainObject(raw.payload)) return { reason: 'Missing payload' };
  // Prompt 2.0 (KI-114-2): an item the planner could not show is reported with its reason and stays in the backup file.
  const renderIssue = recordRenderIssue(raw);
  if (renderIssue) return { reason: renderIssue };
  if (type === 'music_artist_credit' && !readArtistCreditRecord(raw.payload)) return { reason: 'Invalid artist credit data' };
  if (raw.tags !== undefined && (!Array.isArray(raw.tags) || raw.tags.some(tag => typeof tag !== 'string'))) return { reason: 'Invalid tags' };
  if (raw.links !== undefined && !Array.isArray(raw.links)) return { reason: 'Invalid links' };
  if (raw.ownerUserId !== undefined && raw.ownerUserId !== null && (typeof raw.ownerUserId !== 'string' || raw.ownerUserId.length > 180)) {
    return { reason: 'Invalid owner' };
  }
  if (JSON.stringify(raw).length > RESTORE_LIMITS.maxRecordBytes) return { reason: 'Record is larger than the restore limit' };
  // Forward compatibility: unknown record fields are preserved exactly as exported.
  return {
    record: {
      ...(raw as unknown as LifeRecord),
      deletedAt: (raw.deletedAt as string | null | undefined) ?? null,
      tags: (raw.tags as string[] | undefined) ?? [],
      links: (raw.links as LifeRecord['links'] | undefined) ?? [],
      deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : 'restored-backup',
    },
  };
}

function validateRevision(raw: unknown): RevisionRecord | string {
  if (!isPlainObject(raw)) return 'Entry is not an object';
  if (typeof raw.id !== 'string' || !VALID_ID_RE.test(raw.id)) return 'Invalid revision id';
  if (typeof raw.recordId !== 'string' || !VALID_ID_RE.test(raw.recordId)) return 'Invalid record reference';
  if (!isValidTimestamp(raw.timestamp)) return 'Invalid timestamp';
  if (typeof raw.title !== 'string' || typeof raw.content !== 'string') return 'Missing revision content';
  if (raw.content.length + raw.title.length > RESTORE_LIMITS.maxRecordBytes) return 'Revision is larger than the restore limit';
  return raw as unknown as RevisionRecord;
}

function validateLedgerEntry(raw: unknown): TimeLedgerEntry | string {
  if (!isPlainObject(raw)) return 'Entry is not an object';
  if (typeof raw.id !== 'string' || !VALID_ID_RE.test(raw.id)) return 'Invalid entry id';
  if (typeof raw.workspaceId !== 'string' || !VALID_WORKSPACE_ID_RE.test(raw.workspaceId)) return 'Invalid workspace';
  if (!isValidTimestamp(raw.startedAt) || !isValidTimestamp(raw.endedAt)) return 'Invalid timestamp';
  if (typeof raw.activeSeconds !== 'number' || !Number.isFinite(raw.activeSeconds) || raw.activeSeconds < 0) return 'Invalid duration';
  if (typeof raw.date !== 'string' || raw.date.length > 32) return 'Invalid date';
  return raw as unknown as TimeLedgerEntry;
}

function validateOutboxEntry(
  raw: unknown,
  sectionDefaults: { originServerId: string | null; originUserId: string | null }
): { op?: OutboxOp; reason?: string } {
  if (!isPlainObject(raw)) return { reason: 'Outbox entry is not an object' };
  const opId = typeof raw.opId === 'string' ? raw.opId : '';
  if (!VALID_ID_RE.test(opId) || opId.trim() !== opId) return { reason: 'Invalid outbox opId' };
  const recordId = typeof raw.recordId === 'string' ? raw.recordId : '';
  if (!VALID_ID_RE.test(recordId) || recordId.trim() !== recordId) return { reason: 'Invalid outbox recordId' };
  const operation = raw.operation;
  if (operation !== 'upsert' && operation !== 'delete') return { reason: 'Invalid outbox operation type' };
  if (typeof raw.baseRev !== 'number' || !Number.isInteger(raw.baseRev) || raw.baseRev < 0) return { reason: 'Invalid outbox baseRev' };
  if (!isValidTimestamp(raw.createdAt)) return { reason: 'Invalid outbox createdAt timestamp' };
  const attempts = typeof raw.attempts === 'number' && Number.isInteger(raw.attempts) && raw.attempts >= 0 ? Math.min(raw.attempts, 1000) : 0;

  let record: LifeRecord | undefined;
  if (raw.record !== undefined && raw.record !== null) {
    const validated = validateRecord(raw.record);
    if (!validated.record) return { reason: validated.reason ?? `Unsupported outbox record (${validated.unsupported ?? 'unknown'})` };
    if (validated.record.id !== recordId) return { reason: 'Outbox record.id does not match recordId' };
    record = validated.record;
  } else if (operation === 'upsert') {
    return { reason: 'Upsert outbox operation is missing its record payload' };
  }

  const originServerId = typeof raw.originServerId === 'string' && raw.originServerId.trim() ? raw.originServerId.slice(0, 120) : sectionDefaults.originServerId;
  const originUserId = typeof raw.originUserId === 'string' && raw.originUserId.trim()
    ? raw.originUserId.slice(0, 180)
    : record?.ownerUserId ?? sectionDefaults.originUserId;
  const originWorkspaceId = typeof raw.originWorkspaceId === 'string' && VALID_WORKSPACE_ID_RE.test(raw.originWorkspaceId)
    ? raw.originWorkspaceId
    : record?.workspaceId ?? null;
  const originDeviceId = typeof raw.originDeviceId === 'string' && raw.originDeviceId.trim()
    ? raw.originDeviceId.slice(0, 180)
    : record?.deviceId ?? null;
  const rawRefs = Array.isArray(raw.referencedBlobHashes)
    ? raw.referencedBlobHashes.filter((h): h is string => typeof h === 'string' && BLOB_HASH_RE.test(h)).map(h => h.toLowerCase())
    : [];
  const extractedRefs = record ? extractReferencedBlobHashes(record) : [];
  const referencedBlobHashes = [...new Set([...rawRefs, ...extractedRefs])].sort();

  return {
    op: {
      opId,
      recordId,
      operation,
      ...(record ? { record } : {}),
      baseRev: raw.baseRev,
      createdAt: raw.createdAt,
      attempts,
      originServerId,
      originUserId,
      originWorkspaceId,
      originDeviceId,
      referencedBlobHashes,
    },
  };
}

function settingTypeMatches(value: unknown, reference: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (reference === null || reference === undefined) return typeof value !== 'function';
  if (Array.isArray(reference)) return Array.isArray(value);
  if (typeof reference === 'object') return isPlainObject(value);
  return typeof value === typeof reference;
}

function recordOrder(a: LifeRecord, b: LifeRecord): number {
  if (a.rev !== b.rev) return a.rev > b.rev ? 1 : -1;
  const ta = Date.parse(a.updatedAt);
  const tb = Date.parse(b.updatedAt);
  if (ta !== tb) return ta > tb ? 1 : -1;
  return 0;
}

function sameRecord(a: LifeRecord, b: LifeRecord): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function recordStamp(record: LifeRecord): Promise<string> {
  // Server sync can replace a local revision without incrementing its revision number.
  return sha256Hex(new TextEncoder().encode(JSON.stringify(record)).buffer);
}

function detectPlatform(manifest: Record<string, unknown> | null, payload: Record<string, unknown>): string | null {
  const from = isPlainObject(payload.exportedFrom) ? payload.exportedFrom : isPlainObject(manifest?.exportedFrom) ? manifest!.exportedFrom as Record<string, unknown> : null;
  const platform = from && typeof from.platform === 'string' ? from.platform : null;
  return platform && /^[a-z0-9-]{1,40}$/i.test(platform) ? platform : null;
}

async function storageAvailableBytes(): Promise<number | null> {
  try {
    const estimate = await globalThis.navigator?.storage?.estimate?.();
    if (!estimate || typeof estimate.quota !== 'number' || !estimate.quota) return null;
    return Math.max(0, estimate.quota - (estimate.usage ?? 0));
  } catch {
    return null;
  }
}

/** Read and validate a backup, compare it with this device, and return a secret-free preview. Never writes. */
export async function prepareBackupRestore(file: Blob, options: { maxExpandedBytes?: number } = {}): Promise<PreparedRestore> {
  const archive = await readArchive(file, options.maxExpandedBytes ?? RESTORE_LIMITS.maxExpandedBytes);
  const parsed = parseUntrustedJson(archive.dataText);
  const removedKeys = parsed.removedKeys + archive.removedKeys;
  const payload = parsed.value;
  if (!isPlainObject(payload) || payload.format !== SUPPORTED_FORMAT || !Array.isArray(payload.records)) {
    throw new RestoreError('Invalid Planaday/Dayplana backup JSON format.', 'INVALID_FORMAT');
  }

  const warnings: string[] = [];
  const unsupported: string[] = [];
  const issues: RestoreIssue[] = [...archive.archiveIssues];
  if (removedKeys) warnings.push(`${removedKeys} unsafe object key(s) were removed from the backup data.`);
  const appVersion = typeof payload.appVersion === 'string' && payload.appVersion.length <= 40 ? payload.appVersion : null;
  const schemaVersion = typeof payload.schemaVersion === 'number' && Number.isInteger(payload.schemaVersion) ? payload.schemaVersion : null;
  const newerThanThisApp = Boolean(
    (appVersion && compareVersions(appVersion, PLANADAY_RELEASE.version) > 0) ||
    (schemaVersion !== null && schemaVersion > PLANADAY_RELEASE.indexedDbSchemaVersion),
  );
  if (newerThanThisApp) {
    warnings.push('This backup was made by a newer version of Planaday. Unknown record fields are kept as they are; settings this version does not know are not applied.');
  }
  if (payload.records.length > RESTORE_LIMITS.maxRecords) throw new RestoreError('The backup contains more records than can be restored at once.', 'TOO_MANY_RECORDS');

  // Records
  const byId = new Map<string, LifeRecord>();
  let duplicateIds = 0;
  const unsupportedTypes = new Map<string, number>();
  payload.records.forEach((raw, index) => {
    const result = validateRecord(raw);
    if (result.unsupported) {
      unsupportedTypes.set(result.unsupported, (unsupportedTypes.get(result.unsupported) ?? 0) + 1);
      return;
    }
    if (!result.record) {
      issues.push({ kind: 'record', ref: safeRef((raw as { id?: unknown })?.id) ?? `#${index + 1}`, reason: result.reason ?? 'Invalid record' });
      return;
    }
    const existing = byId.get(result.record.id);
    if (existing) {
      duplicateIds++;
      if (recordOrder(result.record, existing) > 0) byId.set(result.record.id, result.record);
    } else {
      byId.set(result.record.id, result.record);
    }
  });
  for (const [type, count] of unsupportedTypes) unsupported.push(`${count} record(s) of type "${safeRef(type)}" are not supported by this version and will not be restored.`);
  if (duplicateIds) warnings.push(`${duplicateIds} duplicate record id(s); the newest copy of each is used.`);
  const records = [...byId.values()];

  // Revisions and time ledger
  const rawRevisions = Array.isArray(payload.revisions) ? payload.revisions.slice(0, RESTORE_LIMITS.maxRevisions) : [];
  const revisions: RevisionRecord[] = [];
  rawRevisions.forEach((raw, index) => {
    const result = validateRevision(raw);
    if (typeof result === 'string') issues.push({ kind: 'revision', ref: safeRef((raw as { id?: unknown })?.id) ?? `#${index + 1}`, reason: result });
    else revisions.push(result);
  });
  const rawLedger = Array.isArray(payload.timeLedger) ? payload.timeLedger.slice(0, RESTORE_LIMITS.maxLedgerEntries) : [];
  const timeLedger: TimeLedgerEntry[] = [];
  rawLedger.forEach((raw, index) => {
    const result = validateLedgerEntry(raw);
    if (typeof result === 'string') issues.push({ kind: 'timeLedger', ref: safeRef((raw as { id?: unknown })?.id) ?? `#${index + 1}`, reason: result });
    else timeLedger.push(result);
  });

  // Settings: known keys with the expected shape only. Device, credential and unknown keys are never applied.
  const defaults = createDefaultSettings();
  const settings: Partial<AppSettings> = {};
  const credentialFields: string[] = [];
  let unknownSettings = 0;
  if (isPlainObject(payload.settings)) {
    for (const [key, value] of Object.entries(payload.settings)) {
      if (!isKnownSettingsKey(key)) {
        unknownSettings++;
        continue;
      }
      const keyClass = SETTINGS_KEY_CLASS[key];
      if (keyClass === 'secret') {
        if (typeof value === 'string' && value.trim()) credentialFields.push(CREDENTIAL_FIELD_LABELS[key] ?? key);
        continue;
      }
      if (keyClass === 'device') {
        if (key === 'entitlement' && isPlainObject(value) && typeof value.purchaseToken === 'string' && value.purchaseToken) {
          credentialFields.push('Store purchase token');
        }
        continue;
      }
      if (!settingTypeMatches(value, (defaults as unknown as Record<string, unknown>)[key])) {
        issues.push({ kind: 'setting', ref: key, reason: 'Unexpected value type' });
        continue;
      }
      (settings as Record<string, unknown>)[key] = value;
    }
  } else if (payload.settings !== undefined) {
    issues.push({ kind: 'setting', reason: 'Settings section is not an object' });
  }
  if (unknownSettings) unsupported.push(`${unknownSettings} setting(s) unknown to this version will not be applied.`);

  // Attachments
  const rawBlobs = Array.isArray(payload.blobsMeta) ? payload.blobsMeta : [];
  const attachments: StagedAttachment[] = [];
  let missing = 0;
  const missingIds: string[] = [];
  let invalid = 0;
  let inertContent = 0;
  let attachmentsVerified = 0;
  const seenHashes = new Set<string>();
  const unusableHashes = new Set<string>();
  for (const raw of rawBlobs) {
    if (!isPlainObject(raw) || typeof raw.hash !== 'string' || !BLOB_HASH_RE.test(raw.hash)) {
      invalid++;
      issues.push({ kind: 'attachment', ref: safeRef((raw as { name?: unknown })?.name), reason: 'Invalid attachment id' });
      continue;
    }
    const hash = raw.hash.toLowerCase();
    if (seenHashes.has(hash)) continue;
    seenHashes.add(hash);
    const size = typeof raw.size === 'number' && Number.isInteger(raw.size) && raw.size >= 0 ? raw.size : -1;
    const name = typeof raw.name === 'string' ? raw.name.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) : 'attachment';
    let mimeType = typeof raw.mimeType === 'string' && raw.mimeType.length <= 200 ? raw.mimeType.toLowerCase() : 'application/octet-stream';
    if (size < 0 || size > RESTORE_LIMITS.maxEntryBytes) {
      invalid++;
      issues.push({ kind: 'attachment', ref: hash.slice(0, 12), reason: 'Invalid attachment size' });
      continue;
    }
    if (archive.fileKind === 'json') continue;
    const bytes = archive.zipBlobs.get(hash);
    if (!bytes) {
      unusableHashes.add(hash);
      missing++;
      if (missingIds.length < RESTORE_LIMITS.maxIssuesReported) missingIds.push(hash);
      continue;
    }
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const digestOk = hash.length === 64 ? (await sha256Hex(buffer)) === hash : legacyBlobHash(buffer) === hash;
    if (!digestOk || buffer.byteLength !== size) {
      unusableHashes.add(hash);
      invalid++;
      issues.push({ kind: 'attachment', ref: hash.slice(0, 12), reason: digestOk ? 'Attachment size does not match' : 'Attachment checksum does not match' });
      continue;
    }
    if (hash.length === 64) attachmentsVerified++;
    if (ACTIVE_CONTENT_MIME.has(mimeType) || ACTIVE_CONTENT_EXT_RE.test(name)) {
      inertContent++;
      mimeType = 'application/octet-stream';
    }
    attachments.push({
      hash: raw.hash.length === 64 ? hash : raw.hash, mimeType, name, size,
      createdAt: isValidTimestamp(raw.createdAt) ? raw.createdAt : new Date().toISOString(), data: buffer,
    });
  }
  if (archive.fileKind === 'json' && rawBlobs.length) {
    warnings.push('JSON backups list attachments but do not contain their files. Use a ZIP backup to restore attachments.');
  }
  if (missing) warnings.push(`${missing} attachment file(s) listed in the backup are missing from it.`);
  if (inertContent) warnings.push(`${inertContent} attachment(s) with executable or web content will be stored as plain downloads.`);

  // Comparison with this device (read only: no settings initialisation, no writes).
  const current = await db.settings.get('app-settings');
  const existing = records.length ? await db.records.bulkGet(records.map(record => record.id)) : [];
  const byType: Record<string, number> = {};
  let newOnThisDevice = 0, newerInBackup = 0, newerOnThisDevice = 0, identical = 0, conflicting = 0;
  let deletedInBackup = 0, alarmsKeptOff = 0, unknownWorkspace = 0, ownedByOtherAccounts = 0;
  const knownWorkspaces = new Set([
    ...((current?.workspaces ?? []).map(ws => ws.id)),
    ...(Array.isArray(settings.workspaces) ? settings.workspaces.map(ws => (ws as { id?: string })?.id).filter(Boolean) as string[] : []),
    ...(current?.activeWorkspaceId ? [current.activeWorkspaceId] : []),
  ]);
  records.forEach((record, index) => {
    byType[record.type] = (byType[record.type] ?? 0) + 1;
    if (record.deletedAt) deletedInBackup++;
    if (!knownWorkspaces.has(record.workspaceId) && !/^ws_(user|shared)_/.test(record.workspaceId)) unknownWorkspace++;
    if (current?.signedInUserId && record.ownerUserId && record.ownerUserId !== current.signedInUserId) ownedByOtherAccounts++;
    const local = existing[index];
    if (quietRestoredAlarm(record, local) !== record) alarmsKeptOff++;
    if (!local) newOnThisDevice++;
    else if (sameRecord(local, record)) identical++;
    else {
      const order = recordOrder(record, local);
      if (order > 0) newerInBackup++;
      else if (order < 0) newerOnThisDevice++;
      else conflicting++;
    }
  });
  // References: links to items that exist nowhere, and records that point at unusable attachments.
  const linkTargets = new Set<string>();
  for (const record of records) {
    for (const link of record.links ?? []) {
      const target = (link as { targetId?: unknown })?.targetId;
      if (typeof target === 'string' && target && !byId.has(target)) linkTargets.add(target);
    }
  }
  const targetList = [...linkTargets].slice(0, 20_000);
  const presentTargets = new Set(targetList.length
    ? (await db.records.bulkGet(targetList)).flatMap((found, index) => found ? [targetList[index]] : [])
    : []);
  let brokenLinks = 0;
  let referencesMissingAttachments = 0;
  for (const record of records) {
    for (const link of record.links ?? []) {
      const target = (link as { targetId?: unknown })?.targetId;
      if (typeof target === 'string' && target && !byId.has(target) && !presentTargets.has(target)) brokenLinks++;
    }
    if (unusableHashes.size) {
      const text = JSON.stringify(record.payload).toLowerCase();
      for (const hash of unusableHashes) {
        if (text.includes(hash)) {
          referencesMissingAttachments++;
          break;
        }
      }
    }
  }
  if (brokenLinks) warnings.push(`${brokenLinks} link(s) point to items that are not in this backup or on this device. They are kept and show as unavailable.`);
  if (referencesMissingAttachments) warnings.push(`${referencesMissingAttachments} record(s) refer to attachments that are missing or damaged in this backup.`);
  if (unknownWorkspace) warnings.push(`${unknownWorkspace} record(s) belong to workspaces this device does not list.`);
  if (ownedByOtherAccounts) warnings.push(`${ownedByOtherAccounts} record(s) are owned by other accounts; the server decides whether they can be uploaded.`);
  const revisionIds = new Set(revisions.map(revision => revision.id));
  const existingRevisions = revisionIds.size ? (await db.revisions.bulkGet([...revisionIds])).filter(Boolean).length : 0;
  const existingLedger = timeLedger.length ? (await db.timeLedger.bulkGet(timeLedger.map(entry => entry.id))).filter(Boolean).length : 0;
  const presentBlobs = attachments.length ? await db.blobs.bulkGet(attachments.map(blob => blob.hash)) : [];
  const alreadyOnThisDevice = presentBlobs.filter(Boolean).length;
  const newAttachmentBytes = attachments.reduce((sum, blob, index) => sum + (presentBlobs[index] ? 0 : blob.size), 0);

  const accountMismatch = Boolean(
    current?.signedInUserId && isPlainObject(payload.settings) && typeof payload.settings.signedInUserId === 'string' &&
    payload.settings.signedInUserId &&
    (current.signedInServerId !== payload.settings.signedInServerId || current.signedInUserId !== payload.settings.signedInUserId),
  );
  if (accountMismatch) warnings.push('This backup was made by a different account. Sign in to that account to restore its records; settings can still be restored.');

  // Prompt 1.8: music history, ratings and pending music changes (separate music database).
  let music: ValidatedMusicBackup | null = null;
  let musicPreview: MusicBackupPreview | null = null;
  if (payload.musicData !== undefined && payload.musicData !== null) {
    try {
      const musicBackup = await import('./musicBackup');
      music = musicBackup.validateMusicBackupSection(payload.musicData);
      if (music) musicPreview = await musicBackup.previewMusicBackupSection(music, current ?? {});
    } catch (err) {
      throw new RestoreError(err instanceof Error ? err.message : 'The music history in this backup could not be read.', 'INVALID_MUSIC_DATA');
    }
    if (music?.invalid) warnings.push(`${music.invalid} music history entr${music.invalid === 1 ? 'y is' : 'ies are'} incomplete and will be skipped.`);
    if (musicPreview?.otherAccountRows) warnings.push(`${musicPreview.otherAccountRows} music history entr${musicPreview.otherAccountRows === 1 ? 'y belongs' : 'ies belong'} to another account and will not be restored.`);
  }

  // Prompt 1.12: portable pending outbox validation and preview (read-only).
  const availableBlobHashes = new Set<string>(attachments.map(blob => blob.hash.toLowerCase()));
  const localBlobKeys = (await db.blobs.toCollection().primaryKeys()).map(k => String(k).toLowerCase());
  for (const k of localBlobKeys) availableBlobHashes.add(k);

  const stagedOutboxOps: OutboxOp[] = [];
  let outboxPreview: OutboxBackupPreview | null = null;
  let outboxOriginServerId: string | null = null;
  let outboxOriginUserId: string | null = null;
  if (payload.pendingOutbox !== undefined && payload.pendingOutbox !== null) {
    if (!isPlainObject(payload.pendingOutbox) || !Array.isArray(payload.pendingOutbox.operations)) {
      issues.push({ kind: 'outbox', reason: 'Pending outbox section is not valid' });
    } else {
      const rawOps = payload.pendingOutbox.operations;
      if (rawOps.length > RESTORE_LIMITS.maxOutboxOps) {
        throw new RestoreError('The backup contains more pending sync operations than can be restored at once.', 'TOO_MANY_OUTBOX_OPS');
      }
      outboxOriginServerId = typeof payload.pendingOutbox.originServerId === 'string' && payload.pendingOutbox.originServerId.trim()
        ? payload.pendingOutbox.originServerId.slice(0, 120)
        : (isPlainObject(payload.settings) && typeof payload.settings.signedInServerId === 'string' ? payload.settings.signedInServerId : null);
      outboxOriginUserId = typeof payload.pendingOutbox.originUserId === 'string' && payload.pendingOutbox.originUserId.trim()
        ? payload.pendingOutbox.originUserId.slice(0, 180)
        : (isPlainObject(payload.settings) && typeof payload.settings.signedInUserId === 'string' ? payload.settings.signedInUserId : null);

      const seenOpIds = new Set<string>();
      for (let i = 0; i < rawOps.length; i++) {
        const validated = validateOutboxEntry(rawOps[i], { originServerId: outboxOriginServerId, originUserId: outboxOriginUserId });
        if (!validated.op) {
          issues.push({ kind: 'outbox', ref: safeRef((rawOps[i] as { opId?: unknown })?.opId) ?? `#${i + 1}`, reason: validated.reason ?? 'Invalid outbox operation' });
          continue;
        }
        if (seenOpIds.has(validated.op.opId)) continue;
        seenOpIds.add(validated.op.opId);
        stagedOutboxOps.push(validated.op);
      }

      const [existingOutbox, localTargetRecords] = await Promise.all([
        stagedOutboxOps.length ? db.outbox.bulkGet(stagedOutboxOps.map(op => op.opId)) : Promise.resolve([]),
        stagedOutboxOps.length ? db.records.bulkGet(stagedOutboxOps.map(op => op.recordId)) : Promise.resolve([]),
      ]);
      const allowedWorkspaces = new Set([
        ...(current?.workspaces ?? []).map(ws => ws.id),
        ...(current?.activeWorkspaceId ? [current.activeWorkspaceId] : []),
      ]);
      const currentServerId = current?.signedInServerId ?? current?.lastSyncServerId ?? null;
      let newToQueue = 0;
      let alreadyQueued = 0;
      let staleOrSuperseded = 0;
      let outboxConflicting = 0;
      let outboxUnauthorized = 0;
      const missingDepHashes = new Set<string>();

      stagedOutboxOps.forEach((op, idx) => {
        const inQueue = existingOutbox[idx];
        const localRec = localTargetRecords[idx];
        const opWs = op.originWorkspaceId ?? op.record?.workspaceId ?? null;
        if (current?.signedInUserId && (
          (op.originUserId && op.originUserId !== current.signedInUserId) ||
          (op.record?.ownerUserId && op.record.ownerUserId !== current.signedInUserId) ||
          (opWs && allowedWorkspaces.size > 0 && !allowedWorkspaces.has(opWs)) ||
          (localRec?.ownerUserId && localRec.ownerUserId !== current.signedInUserId)
        )) {
          outboxUnauthorized++;
          return;
        }
        if (inQueue) {
          alreadyQueued++;
          return;
        }
        if (localRec) {
          if (op.operation === 'upsert' && op.record) {
            if (localRec.deletedAt && !op.record.deletedAt) {
              if (Date.parse(op.record.updatedAt) > Date.parse(localRec.updatedAt)) outboxConflicting++;
              else staleOrSuperseded++;
              return;
            }
            const ord = recordOrder(op.record, localRec);
            if (ord < 0) {
              staleOrSuperseded++;
              return;
            }
            if (ord === 0 && !sameRecord(op.record, localRec)) {
              outboxConflicting++;
              return;
            }
          } else if (op.operation === 'delete') {
            if (localRec.deletedAt && localRec.rev >= op.baseRev + 1) {
              staleOrSuperseded++;
              return;
            }
            if (!localRec.deletedAt && localRec.rev > op.baseRev && Date.parse(localRec.updatedAt) > Date.parse(op.createdAt)) {
              outboxConflicting++;
              return;
            }
          }
        }
        newToQueue++;
        for (const h of op.referencedBlobHashes ?? []) {
          if (!availableBlobHashes.has(h.toLowerCase())) missingDepHashes.add(h.toLowerCase());
        }
      });

      const serverMismatch = Boolean(outboxOriginServerId && currentServerId && outboxOriginServerId !== currentServerId);
      outboxPreview = {
        total: rawOps.length,
        valid: stagedOutboxOps.length,
        newToQueue,
        alreadyQueued,
        staleOrSuperseded,
        conflicting: outboxConflicting,
        unauthorized: outboxUnauthorized,
        missingAttachmentDeps: missingDepHashes.size,
        missingAttachmentHashes: [...missingDepHashes].slice(0, RESTORE_LIMITS.maxIssuesReported),
        originServerId: outboxOriginServerId,
        originUserId: outboxOriginUserId,
        serverMismatch,
      };
      if (outboxUnauthorized) {
        warnings.push(`${outboxUnauthorized} pending sync operation(s) belong to another account or unauthorized workspace and will not be restored.`);
      }
      if (missingDepHashes.size) {
        warnings.push(`${missingDepHashes.size} attachment file(s) referenced by pending offline changes are not available in this backup or on this device.`);
      }
      if (serverMismatch && newToQueue > 0) {
        warnings.push('Pending offline changes in this backup were created for a different sync server and will wait for explicit confirmation before replaying.');
      }
    }
  }

  // Prompt 1.12: logical native state validation and preview (stopwatches, active timers, alarms, custom sounds).
  const validatedNativeState = validateNativeStateBackup(payload.nativeState, {
    records,
    settings,
    availableBlobHashes,
  });
  let nativeStatePreview: NativeStateBackupPreview | null = null;
  if (validatedNativeState) {
    for (const w of validatedNativeState.warnings) warnings.push(w);
    for (const bad of validatedNativeState.invalidEntries) {
      issues.push({ kind: 'nativeState', ref: bad.ref, reason: bad.reason });
    }
    nativeStatePreview = {
      stopwatchCount: validatedNativeState.stopwatchCount,
      runningStopwatchCount: validatedNativeState.runningStopwatchCount,
      lapCount: validatedNativeState.lapCount,
      pinnedZoneCount: validatedNativeState.pinnedZoneCount,
      activeTimersInBackup: validatedNativeState.activeTimersInBackup,
      pausedTimersInBackup: validatedNativeState.pausedTimersInBackup,
      expiredTimersOnThisDevice: validatedNativeState.expiredTimersOnThisDevice,
      alarmsInBackup: validatedNativeState.alarmsInBackup,
      customSoundBlobCount: validatedNativeState.customSoundBlobHashes.length,
      missingCustomSoundBlobCount: validatedNativeState.missingCustomSoundBlobHashes.length,
      clockSkewDetected: validatedNativeState.clockSkewDetected,
    };
  }
  const exclusions = Array.isArray(archive.manifest?.exclusions)
    ? (archive.manifest!.exclusions as unknown[]).filter((s): s is string => typeof s === 'string').slice(0, 20)
    : [];

  const settingsSummary = RESTORE_CATEGORIES.filter(c => !DATA_RESTORE_CATEGORIES.has(c.id)).map(category => {
    const keys = (Object.keys(settings) as Array<keyof AppSettings>).filter(key => SETTINGS_KEY_CLASS[key] === category.id);
    const differing = keys.filter(key => JSON.stringify(settings[key]) !== JSON.stringify(current?.[key])).length;
    return { id: category.id as SettingsRestoreCategory, keysInBackup: keys.length, keysDiffering: differing };
  });

  const artworkOverrideRecords = records.filter(record => record.type === 'music_artwork_override');
  const plannerRecords = records.filter(record => record.type !== 'music_artwork_override');
  const artworkBlobHashes = new Set<string>();
  let activeArtworkOverrides = 0;
  let removedArtworkOverrides = 0;
  for (const ov of artworkOverrideRecords) {
    const p = ov.payload as { state?: unknown; blobHash?: unknown } | undefined;
    if (p?.state === 'removed') removedArtworkOverrides++;
    else activeArtworkOverrides++;
    if (typeof p?.blobHash === 'string' && /^[a-f0-9]{64}$/i.test(p.blobHash)) {
      artworkBlobHashes.add(p.blobHash.toLowerCase());
    }
  }
  const plannerBlobRefs = new Set<string>();
  if (artworkBlobHashes.size > 0) {
    for (const pr of plannerRecords) {
      const text = JSON.stringify(pr.payload).toLowerCase();
      for (const h of artworkBlobHashes) {
        if (text.includes(h)) plannerBlobRefs.add(h);
      }
    }
  }
  const artworkAssets = attachments.filter(blob => artworkBlobHashes.has(blob.hash.toLowerCase()));
  const plannerAttachments = attachments.filter(blob => {
    const h = blob.hash.toLowerCase();
    return !artworkBlobHashes.has(h) || plannerBlobRefs.has(h);
  });

  const estimatedBytes = archive.dataBytes + newAttachmentBytes;
  const availableBytes = await storageAvailableBytes();
  const sufficient = availableBytes === null ? null : availableBytes >= Math.ceil(estimatedBytes * 1.2);
  if (sufficient === false) warnings.push('This device may not have enough free storage for this restore.');

  const hasNativeStateData = Boolean(
    validatedNativeState && (
      validatedNativeState.stopwatchCount > 0 ||
      validatedNativeState.pinnedZoneCount > 0 ||
      validatedNativeState.activeTimersInBackup > 0 ||
      validatedNativeState.pausedTimersInBackup > 0 ||
      validatedNativeState.expiredTimersOnThisDevice > 0 ||
      validatedNativeState.alarmsInBackup > 0 ||
      validatedNativeState.customSoundBlobHashes.length > 0
    )
  );
  const hasMusicData = Boolean(
    musicPreview &&
    musicPreview.events +
      musicPreview.ratings +
      musicPreview.deviceRatings +
      (musicPreview.smartPlaylists ?? 0) +
      (musicPreview.savedQueues ?? 0) +
      (musicPreview.trackAnnotations ?? 0) +
      (musicPreview.excludedDuplicates ?? 0) > 0
  );

  const available = (id: RestoreCategory) => {
    if (id === 'records') return plannerRecords.length > 0 || revisions.length > 0 || timeLedger.length > 0;
    if (id === 'attachments') return plannerAttachments.length > 0;
    if (id === 'outbox') return stagedOutboxOps.length > 0;
    if (id === 'native_state') return hasNativeStateData;
    if (id === 'music_artwork') return artworkOverrideRecords.length > 0;
    if (id === 'music_data') return hasMusicData;
    return settingsSummary.some(entry => entry.id === id && entry.keysInBackup > 0);
  };
  const preview: BackupPreview = {
    fileKind: archive.fileKind,
    formatVersion: SUPPORTED_FORMAT,
    manifestVersion: typeof archive.manifest?.formatVersion === 'number' ? archive.manifest.formatVersion : null,
    createdAt: isValidTimestamp(payload.exportedAt) ? payload.exportedAt : null,
    appVersion,
    schemaVersion,
    platform: detectPlatform(archive.manifest, payload),
    integrity: {
      manifestPresent: Boolean(archive.manifest),
      dataDigestVerified: archive.dataDigestVerified,
      legacyDigest: archive.legacyDigest,
      attachmentsVerified,
    },
    records: {
      total: payload.records.length, valid: records.length, byType, newOnThisDevice, newerInBackup, newerOnThisDevice,
      identical, conflicting, deletedInBackup, alarmsKeptOff, duplicateIds, unknownWorkspace, ownedByOtherAccounts,
      brokenLinks, referencesMissingAttachments,
    },
    revisions: { total: rawRevisions.length, valid: revisions.length, newOnThisDevice: revisions.length - existingRevisions },
    timeLedger: { total: rawLedger.length, valid: timeLedger.length, newOnThisDevice: timeLedger.length - existingLedger },
    attachments: {
      listed: rawBlobs.length, included: attachments.length, bytes: attachments.reduce((sum, blob) => sum + blob.size, 0),
      alreadyOnThisDevice, missing, missingIds, invalid, inertContent,
    },
    musicArtwork: {
      overrides: artworkOverrideRecords.length,
      activeOverrides: activeArtworkOverrides,
      removedOverrides: removedArtworkOverrides,
      assetsIncluded: artworkAssets.length,
      assetsBytes: artworkAssets.reduce((sum, blob) => sum + blob.size, 0),
    },
    musicData: musicPreview,
    outbox: outboxPreview,
    nativeState: nativeStatePreview,
    exclusions,
    settings: settingsSummary,
    categories: RESTORE_CATEGORIES.map(category => ({ ...category, available: available(category.id) })),
    neverRestored: NEVER_RESTORED,
    credentials: { includedInBackup: credentialFields.length > 0, fieldsFound: credentialFields, willBeRestored: false },
    estimatedBytes,
    storage: { availableBytes, sufficient },
    accountMismatch,
    newerThanThisApp,
    unsupported,
    warnings,
    invalidEntries: issues.slice(0, RESTORE_LIMITS.maxIssuesReported),
    invalidEntryCount: issues.filter(issue => issue.kind !== 'archive').length,
    canRestore: true,
    blockingReason: null,
  };
  if (!records.length && !Object.keys(settings).length && !attachments.length && !revisions.length && !timeLedger.length && !hasMusicData && !stagedOutboxOps.length && !hasNativeStateData) {
    preview.canRestore = false;
    preview.blockingReason = 'The backup contains nothing this version can restore.';
  }
  return {
    preview,
    staged: {
      records, revisions, timeLedger, settings, attachments, dataBytes: archive.dataBytes, music,
      outboxOps: stagedOutboxOps, outboxOriginServerId, outboxOriginUserId, nativeState: validatedNativeState,
      targetServerId: current?.signedInServerId ?? undefined, targetUserId: current?.signedInUserId ?? undefined,
    },
  };
}

export async function previewBackup(file: Blob): Promise<BackupPreview> {
  return (await prepareBackupRestore(file)).preview;
}

export function defaultRestoreCategories(preview?: BackupPreview): RestoreCategory[] {
  return RESTORE_CATEGORIES.filter(category => category.defaultSelected &&
    (!preview || preview.categories.find(entry => entry.id === category.id)?.available !== false)).map(category => category.id);
}

// ---------------------------------------------------------------- apply

function unionById<T extends { id: string }>(current: T[] | undefined, restored: unknown): T[] {
  const merged = new Map<string, T>();
  for (const item of current ?? []) merged.set(item.id, item);
  if (Array.isArray(restored)) {
    for (const item of restored) {
      if (isPlainObject(item) && typeof item.id === 'string' && VALID_ID_RE.test(item.id)) merged.set(item.id, item as unknown as T);
    }
  }
  return [...merged.values()];
}

function buildSettingsPatch(staged: Partial<AppSettings>, current: AppSettings, categories: Set<RestoreCategory>): Partial<AppSettings> {
  const patch: Partial<AppSettings> = {};
  for (const key of Object.keys(staged) as Array<keyof AppSettings>) {
    const keyClass = SETTINGS_KEY_CLASS[key];
    if (keyClass === 'device' || keyClass === 'secret' || keyClass === 'connections' ||
        (current.signedInUserId && keyClass === 'workspaces')) continue;
    if (!categories.has(keyClass)) continue;
    (patch as Record<string, unknown>)[key] = staged[key];
  }
  if ('workspaces' in patch) {
    patch.workspaces = unionById(current.workspaces, patch.workspaces);
    if (!patch.workspaces.length) delete patch.workspaces;
  }
  // The active workspace and profile are this device's current view: changed only when the current one is gone.
  const workspaceIds = new Set((patch.workspaces ?? current.workspaces ?? []).map(ws => ws.id));
  if ('activeWorkspaceId' in patch && (workspaceIds.has(current.activeWorkspaceId) || !workspaceIds.has(String(patch.activeWorkspaceId)))) {
    delete patch.activeWorkspaceId;
  }
  if ('familyProfiles' in patch) patch.familyProfiles = unionById(current.familyProfiles, patch.familyProfiles);
  const profileIds = new Set((patch.familyProfiles ?? current.familyProfiles ?? []).map(profile => profile.id));
  if ('activeProfileId' in patch && (current.activeProfileId === 'all' || profileIds.has(current.activeProfileId) ||
    (patch.activeProfileId !== 'all' && !profileIds.has(String(patch.activeProfileId))))) {
    delete patch.activeProfileId;
  }
  for (const key of Object.keys(patch) as Array<keyof AppSettings>) {
    if (JSON.stringify(patch[key]) === JSON.stringify(current[key])) delete patch[key];
  }
  return patch;
}

function safeRestoredConnectionPreferences(staged: Partial<AppSettings>, current: AppSettings): {
  patch: Partial<AppSettings> | null; outcome: string;
} {
  const keys = ['syncServerUrl', 'syncFallbackUrl', 'syncFallbackEndpoints', 'connectionManagerConfig'] as const;
  if (keys.some(key => staged[key] !== undefined && JSON.stringify(staged[key]) !== JSON.stringify(current[key]))) {
    return { patch: null, outcome: 'Kept your current sync addresses. Add any address you recognize directly in Sync settings before using it.' };
  }
  return { patch: isPlainObject(staged.syncPolicy) ? { syncPolicy: staged.syncPolicy } : {},
    outcome: 'Kept the sync addresses and sign-in already saved on this device.' };
}

/**
 * Apply a prepared backup. Writes happen in one IndexedDB transaction: any failure leaves the device unchanged.
 * Default categories and merge mode never overwrite a newer local record, never sign out, and never change
 * connection, integration or notification settings.
 */
export async function applyBackupRestore(prepared: PreparedRestore, selection: RestoreSelection = {}): Promise<RestoreReport> {
  const end = beginBackupRestore();
  try {
    return await applyPreparedRestore(prepared, selection);
  } finally {
    end();
  }
}

async function applyPreparedRestore(prepared: PreparedRestore, selection: RestoreSelection): Promise<RestoreReport> {
  const startedAt = new Date().toISOString();
  const mode: RestoreMergeMode = selection.mode ?? 'merge';
  if (!['merge', 'skip-existing', 'replace'].includes(mode)) throw new RestoreError('Unknown restore mode.', 'INVALID_MODE');
  const requested = new Set<RestoreCategory>(selection.categories ?? defaultRestoreCategories(prepared.preview));
  const { staged, preview } = prepared;
  const skipped: RestoreReport['categoriesSkipped'] = [];
  const warnings = [...preview.warnings];

  if (preview.accountMismatch && (requested.has('records') || requested.has('attachments') || requested.has('music_artwork') || requested.has('outbox'))) {
    throw new RestoreError('Sign in to the account that created this backup before restoring it.', 'ACCOUNT_MISMATCH');
  }
  const artworkBlobHashes = new Set<string>();
  for (const rec of staged.records) {
    if (rec.type !== 'music_artwork_override') continue;
    const h = (rec.payload as { blobHash?: unknown } | undefined)?.blobHash;
    if (typeof h === 'string' && /^[a-f0-9]{64}$/i.test(h)) artworkBlobHashes.add(h.toLowerCase());
  }
  const plannerBlobRefs = new Set<string>();
  if (artworkBlobHashes.size > 0) {
    for (const rec of staged.records) {
      if (rec.type === 'music_artwork_override') continue;
      const text = JSON.stringify(rec.payload).toLowerCase();
      for (const h of artworkBlobHashes) {
        if (text.includes(h)) plannerBlobRefs.add(h);
      }
    }
  }
  const selectedRecords = staged.records.filter(rec =>
    rec.type === 'music_artwork_override' ? requested.has('music_artwork') :
      rec.type === 'music_artist_credit' ? requested.has('music_data') || requested.has('records') : requested.has('records')
  );
  const selectedAttachments = staged.attachments.filter(blob => {
    const h = blob.hash.toLowerCase();
    const isArtworkBlob = artworkBlobHashes.has(h);
    const isPlannerBlob = !isArtworkBlob || plannerBlobRefs.has(h);
    return (requested.has('music_artwork') && isArtworkBlob) || (requested.has('attachments') && isPlannerBlob);
  });

  const availableBytes = await storageAvailableBytes();
  const needed = Math.ceil((((requested.has('records') || requested.has('music_artwork') || requested.has('music_data')) ? staged.dataBytes : 0) +
    selectedAttachments.reduce((sum, blob) => sum + blob.size, 0)) * 1.2);
  if (availableBytes !== null && needed > availableBytes) {
    throw new RestoreError('There is not enough free storage on this device to restore this backup. Nothing was changed.', 'INSUFFICIENT_STORAGE');
  }

  const currentBefore = await getOrInitSettings();
  let connectionPatch: Partial<AppSettings> = {};
  let connectionOutcome = 'Not selected. This device kept its sync addresses and sign-in.';
  if (requested.has('connections')) {
    const hasConnectionKeys = (Object.keys(staged.settings) as Array<keyof AppSettings>).some(key => SETTINGS_KEY_CLASS[key] === 'connections');
    if (!hasConnectionKeys) {
      connectionOutcome = 'The backup has no sync addresses.';
      skipped.push({ id: 'connections', reason: connectionOutcome });
    } else {
      const verified = safeRestoredConnectionPreferences(staged.settings, currentBefore);
      connectionOutcome = verified.outcome;
      if (verified.patch) connectionPatch = verified.patch;
      else skipped.push({ id: 'connections', reason: verified.outcome });
    }
  }

  const records: RestoreReport['records'] = { added: 0, updated: 0, replaced: 0, keptNewerOnDevice: 0,
    unchanged: 0, conflictsKeptLocal: 0, alarmsKeptOff: 0, unauthorized: 0 };
  const attachments = { added: 0, alreadyPresent: 0, missing: preview.attachments.missing, invalid: preview.attachments.invalid, inertContent: 0 };
  const outboxBox: { value: OutboxRestoreResult | null } = { value: null };
  let stopwatchesRestored = false;
  let clockSkewClamped = false;
  let expiredTimersMarkedDone = 0;
  let pausedTimersPreserved = 0;
  let revisionsAdded = 0;
  let timeLedgerAdded = 0;
  const written: LifeRecord[] = [];
  const writtenOutboxOpIds: string[] = [];
  let settingsKeysChanged: string[] = [];
  let expectedSettings: Partial<AppSettings> = {};
  let checkpointCreatedAt: string | null = null;
  const restoreId = createId('rst');
  const hasPlannerRecords = staged.records.some(r => r.type !== 'music_artwork_override') || staged.revisions.length > 0 || staged.timeLedger.length > 0;
  const hasArtworkOverrides = staged.records.some(r => r.type === 'music_artwork_override');
  const restoreAnyRecords = selectedRecords.length > 0 || (requested.has('records') && (staged.revisions.length > 0 || staged.timeLedger.length > 0));
  const restoreAttachments = selectedAttachments.length > 0;
  const restoreOutbox = requested.has('outbox') && staged.outboxOps.length > 0;
  // Prompt 2.0 (KI-114-1): unsent alarm changes are held for review. The local copy of such an alarm is not replaced here.
  const backupAlarms = new Map(staged.records.filter(record => record.type === 'alarm').map(record => [record.id, record]));
  const recoveringAlarmIds = new Set(restoreOutbox ? staged.outboxOps
    .filter(op => op.record?.type === 'alarm' || (!op.record && backupAlarms.has(op.recordId)))
    .map(op => op.recordId) : []);
  const restoreNativeState = requested.has('native_state') && Boolean(staged.nativeState);
  if (requested.has('attachments') && !staged.attachments.some(b => !artworkBlobHashes.has(b.hash.toLowerCase()) || plannerBlobRefs.has(b.hash.toLowerCase()))) {
    skipped.push({ id: 'attachments', reason: 'The backup contains no attachment files.' });
  }
  if (requested.has('music_artwork') && !hasArtworkOverrides) {
    skipped.push({ id: 'music_artwork', reason: 'The backup contains no manual music covers.' });
  }
  if (requested.has('outbox') && staged.outboxOps.length === 0) {
    skipped.push({ id: 'outbox', reason: 'The backup contains no pending offline changes.' });
  }
  if (requested.has('native_state') && !staged.nativeState) {
    skipped.push({ id: 'native_state', reason: 'The backup contains no native stopwatch or timer state.' });
  }

  const nowMs = Date.now();
  const needsPostCommitSteps = requested.has('music_data') || restoreNativeState || restoreAnyRecords;

  await db.transaction('rw', [db.records, db.revisions, db.timeLedger, db.settings, db.outbox, db.blobs, db.syncConflicts], async () => {
    const now = new Date(nowMs).toISOString();
    const current = await getOrInitSettings();
    if ((current.signedInServerId ?? undefined) !== staged.targetServerId || (current.signedInUserId ?? undefined) !== staged.targetUserId) {
      throw new RestoreError('The signed-in account changed. Preview the backup again in the current account.', 'ACCOUNT_MISMATCH');
    }
    if (requested.has('connections') && safeRestoredConnectionPreferences(staged.settings, current).patch === null) {
      connectionPatch = {};
    }
    const checkpoint: RestoreCheckpoint = {
      id: RESTORE_CHECKPOINT_ID, createdAt: now, appVersion: PLANADAY_RELEASE.version,
      replacedRecords: [], addedRecords: [], addedOutboxOpIds: [], previousSettings: {}, restoredSettings: {},
    };
    const allowedWorkspaces = new Set(current.workspaces.map(workspace => workspace.id));
    allowedWorkspaces.add(current.activeWorkspaceId);

    if (restoreAnyRecords) {
      const existing = selectedRecords.length ? await db.records.bulkGet(selectedRecords.map(record => record.id)) : [];
      const toWrite: LifeRecord[] = [];
      const priorRecords = new Map(existing.filter(record => record !== undefined).map(record => [record.id, record]));
      const unauthorized = new Set<string>();
      selectedRecords.forEach((backupRecord, index) => {
        const local = existing[index];
        const artistCredit = backupRecord.type === 'music_artist_credit' ? readArtistCreditRecord(backupRecord.payload) : undefined;
        if (artistCredit) {
          const account = current.signedInUserId ? `u_${current.signedInServerId ? `${current.signedInServerId}_` : ''}${current.signedInUserId}_` : 'local_';
          const prefix = account.replace(/[^a-zA-Z0-9_-]/g, '_');
          if (!artistCredit.profileScope.startsWith(prefix) || (backupRecord.ownerUserId ?? undefined) !== (current.signedInUserId ?? undefined) ||
              backupRecord.sharePermission === 'edit' || backupRecord.sharePermission === 'read' || (local && local.type !== backupRecord.type)) {
            records.unauthorized++;
            return;
          }
        }
        if (current.signedInUserId && (!allowedWorkspaces.has(backupRecord.workspaceId) ||
            (backupRecord.sharePermission && (!artistCredit || backupRecord.sharePermission !== 'owner')) ||
            (local?.sharePermission && (!artistCredit || local.sharePermission !== 'owner')) ||
            (backupRecord.ownerUserId && backupRecord.ownerUserId !== current.signedInUserId) ||
            (local?.ownerUserId && local.ownerUserId !== current.signedInUserId) ||
            (local && local.workspaceId !== backupRecord.workspaceId))) {
          unauthorized.add(backupRecord.id);
          records.unauthorized++;
          return;
        }
        const normalizedBackupRecord = artistCredit && artistCredit.kind === 'preference'
          ? { ...backupRecord, payload: { ...artistCredit, policy: encodeArtistCreditPolicy(artistCredit.policy) } }
          : backupRecord;
        let next: LifeRecord | null = null;
        if (local && recoveringAlarmIds.has(backupRecord.id)) {
          // The existing alarm remains authoritative until the recovered operation is reviewed.
          records.keptNewerOnDevice++;
          return;
        }
        if (!local) {
          next = normalizedBackupRecord;
          records.added++;
        } else if (sameRecord(local, normalizedBackupRecord)) {
          records.unchanged++;
        } else if (mode === 'skip-existing') {
          records.keptNewerOnDevice++;
        } else if (mode === 'merge' && Boolean(local.deletedAt) !== Boolean(backupRecord.deletedAt)) {
          records.conflictsKeptLocal++;
        } else if (mode === 'replace') {
          // Explicit replace: the backup copy becomes the newest revision so sync keeps it.
          const prior = artistCredit && readArtistCreditRecord(local.payload);
          const replacedArtistPayload = artistCredit
            ? {
                ...artistCredit,
                ...(artistCredit.kind === 'preference' ? { policy: encodeArtistCreditPolicy(artistCredit.policy) } : {}),
                changeId: createId('credit'),
                changedAt: Math.max(Date.parse(now), (prior?.changedAt ?? 0) + 1),
              }
            : undefined;
          next = { ...normalizedBackupRecord, rev: Math.max(backupRecord.rev, local.rev) + 1, updatedAt: now,
            ...(replacedArtistPayload ? { payload: replacedArtistPayload } : {}) };
          records.replaced++;
        } else {
          const prior = artistCredit && readArtistCreditRecord(local.payload);
          const order = artistCredit && prior ? compareArtistCreditChanges(artistCredit, prior) : recordOrder(backupRecord, local);
          if (order > 0) {
            next = normalizedBackupRecord;
            records.updated++;
          } else if (order < 0) {
            records.keptNewerOnDevice++;
          } else {
            records.conflictsKeptLocal++;
          }
        }
        if (!next) return;
        const quiet = recoveringAlarmIds.has(next.id) ? quietAlarmForReview(next) : quietRestoredAlarm(next, local);
        if (quiet !== next) records.alarmsKeptOff++;
        const timerChecked = sanitizeRestoredTimerRecord(quiet, nowMs);
        if (timerChecked.disposition === 'expired_done') expiredTimersMarkedDone++;
        else if (timerChecked.disposition === 'paused_preserved') pausedTimersPreserved++;
        toWrite.push(timerChecked.record);
      });
      for (let i = 0; i < toWrite.length; i += 128) {
        const batch = toWrite.slice(i, i + 128);
        const stamps = await Dexie.waitFor(Promise.all(batch.map(recordStamp)));
        batch.forEach((record, index) => {
          const previous = priorRecords.get(record.id);
          if (previous) checkpoint.replacedRecords.push({ previous, restoredRev: record.rev, expectedStamp: stamps[index] });
          else checkpoint.addedRecords.push({ id: record.id, rev: record.rev, expectedStamp: stamps[index] });
        });
      }
      if (toWrite.length) await db.records.bulkPut(toWrite);
      written.push(...toWrite);

      if (requested.has('records') && staged.revisions.length) {
        const present = await db.revisions.bulkGet(staged.revisions.map(revision => revision.id));
        const missingRevisions = staged.revisions.filter((revision, index) => !present[index] && !unauthorized.has(revision.recordId));
        if (missingRevisions.length) await db.revisions.bulkPut(missingRevisions);
        revisionsAdded = missingRevisions.length;
      }
      if (requested.has('records') && staged.timeLedger.length) {
        const present = await db.timeLedger.bulkGet(staged.timeLedger.map(entry => entry.id));
        const entries = staged.timeLedger.filter((_, index) => !present[index]);
        if (entries.length) await db.timeLedger.bulkPut(entries);
        timeLedgerAdded = staged.timeLedger.filter((_, index) => !present[index]).length;
      }
      for (const record of toWrite) {
        if (record.type === 'music_artist_credit' ? current.signedInUserId : selection.queueForSyncReconcile) {
          await db.outbox.put({ opId: createId('op'), recordId: record.id, operation: 'upsert', record, baseRev: 0, createdAt: now, attempts: 0 });
        }
      }
    }

    if (restoreAttachments) {
      const present = await db.blobs.bulkGet(selectedAttachments.map(blob => blob.hash));
      const fresh: BlobRecord[] = [];
      selectedAttachments.forEach((blob, index) => {
        if (present[index]) {
          attachments.alreadyPresent++;
          return;
        }
        fresh.push({ ...blob, synced: false });
      });
      attachments.inertContent = preview.attachments.inertContent;
      if (fresh.length) await db.blobs.bulkPut(fresh);
      attachments.added = fresh.length;
    }

    // Prompt 1.12: portable outbox restoration preserving exact opId, ordering, ownership & conflict safety.
    if (restoreOutbox) {
      const outboxResult: OutboxRestoreResult = {
        restored: 0,
        alreadyQueued: 0,
        skippedStale: 0,
        skippedUnauthorized: 0,
        conflictsRecorded: 0,
        missingAttachmentDeps: 0,
        awaitingServerConfirmation: 0,
      };
      outboxBox.value = outboxResult;
      const currentServerId = current.signedInServerId ?? current.lastSyncServerId ?? null;
      const existingOutbox = await db.outbox.bulkGet(staged.outboxOps.map(op => op.opId));
      const recoveryReceipts = await db.syncConflicts.bulkGet(staged.outboxOps.map(op => alarmRecoveryReceiptId(op.opId)));
      const existingByRecord = new Map<string, OutboxOp>();
      for (const row of await db.outbox.toArray()) existingByRecord.set(row.recordId, row);
      const writtenById = new Map<string, LifeRecord>(written.map(r => [r.id, r]));
      const missingDepSet = new Set<string>();
      const opsToPut: OutboxOp[] = [];
      const blobsToMarkUnsynced = new Set<string>();
      const conflictsToPut: SyncConflict[] = [];

      for (let i = 0; i < staged.outboxOps.length; i++) {
        const op = staged.outboxOps[i];
        const localRec = writtenById.get(op.recordId) ?? (await db.records.get(op.recordId));
        const opWs = op.originWorkspaceId ?? op.record?.workspaceId ?? null;
        if (current.signedInUserId && (
          (op.originUserId && op.originUserId !== current.signedInUserId) ||
          (op.record?.ownerUserId && op.record.ownerUserId !== current.signedInUserId) ||
          (opWs && !allowedWorkspaces.has(opWs)) ||
          (localRec?.ownerUserId && localRec.ownerUserId !== current.signedInUserId)
        )) {
          outboxResult.skippedUnauthorized++;
          continue;
        }
        if (existingOutbox[i] || recoveryReceipts[i]?.alarmRecoveryReceipt) {
          outboxResult.alreadyQueued++;
          continue;
        }
        const alarmSource = op.record ?? backupAlarms.get(op.recordId) ?? localRec;
        if (alarmSource?.type === 'alarm') {
          if (localRec && (localRec.type !== 'alarm' || localRec.workspaceId !== alarmSource.workspaceId) ||
            (opWs && opWs !== alarmSource.workspaceId)) {
            outboxResult.skippedUnauthorized++;
            continue;
          }
          const newerLocalOp = existingByRecord.get(op.recordId);
          // A newer unsent change on this device wins, and a restore never brings back an alarm deleted here.
          if ((newerLocalOp && newerLocalOp.opId !== op.opId && newerLocalOp.createdAt >= op.createdAt) ||
            (localRec?.deletedAt && !writtenById.has(op.recordId))) {
            outboxResult.skippedStale++;
            continue;
          }
          const importedLocally = !localRec || writtenById.has(op.recordId);
          const localSnapshot = localRec ?? quietAlarmForReview(alarmSource);
          if (!localRec) {
            await db.records.put(localSnapshot);
            checkpoint.addedRecords.push({ id: localSnapshot.id, rev: localSnapshot.rev,
              expectedStamp: await Dexie.waitFor(recordStamp(localSnapshot)) });
            written.push(localSnapshot);
            writtenById.set(localSnapshot.id, localSnapshot);
          }
          opsToPut.push({
            ...op, originServerId: op.originServerId ?? staged.outboxOriginServerId,
            originUserId: op.originUserId ?? staged.outboxOriginUserId, originWorkspaceId: opWs ?? alarmSource.workspaceId,
            attempts: 0, restoredFromBackupAt: now, alarmRecovery: { localSnapshot, importedLocally },
          });
          writtenOutboxOpIds.push(op.opId);
          checkpoint.addedOutboxOpIds!.push(op.opId);
          outboxResult.restored++;
          outboxResult.awaitingAlarmReview = (outboxResult.awaitingAlarmReview ?? 0) + 1;
          existingByRecord.set(op.recordId, opsToPut[opsToPut.length - 1]);
          for (const hash of op.referencedBlobHashes ?? []) {
            const present = await db.blobs.get(hash);
            if (present?.synced) blobsToMarkUnsynced.add(hash);
            if (!present) missingDepSet.add(hash);
          }
          continue;
        }
        // If another outbox op already exists locally for this recordId with same or newer state, keep it idempotently.
        const existingLocalForRec = existingByRecord.get(op.recordId);
        if (existingLocalForRec && existingLocalForRec.createdAt >= op.createdAt && existingLocalForRec.opId !== op.opId) {
          outboxResult.skippedStale++;
          continue;
        }
        if (localRec) {
          if (op.operation === 'upsert' && op.record) {
            if (localRec.deletedAt && !op.record.deletedAt) {
              // Never resurrect a deleted record silently! Preserve deletion and record conflict if edit is newer.
              if (Date.parse(op.record.updatedAt) > Date.parse(localRec.updatedAt)) {
                conflictsToPut.push({
                  id: createId('conf'),
                  recordId: op.recordId,
                  localRecord: localRec,
                  remoteRecord: op.record,
                  createdAt: now,
                  resolved: false,
                });
                outboxResult.conflictsRecorded++;
              } else {
                outboxResult.skippedStale++;
              }
              continue;
            }
            const ord = recordOrder(op.record, localRec);
            if (ord < 0) {
              outboxResult.skippedStale++;
              continue;
            }
            if (ord === 0 && !sameRecord(op.record, localRec)) {
              conflictsToPut.push({
                id: createId('conf'),
                recordId: op.recordId,
                localRecord: localRec,
                remoteRecord: op.record,
                createdAt: now,
                resolved: false,
              });
              outboxResult.conflictsRecorded++;
              continue;
            }
          } else if (op.operation === 'delete') {
            if (localRec.deletedAt && localRec.rev >= op.baseRev + 1) {
              outboxResult.skippedStale++;
              continue;
            }
            if (!localRec.deletedAt && localRec.rev > op.baseRev && Date.parse(localRec.updatedAt) > Date.parse(op.createdAt)) {
              conflictsToPut.push({
                id: createId('conf'),
                recordId: op.recordId,
                localRecord: localRec,
                remoteRecord: op.record ?? { ...localRec, deletedAt: op.createdAt, updatedAt: op.createdAt },
                createdAt: now,
                resolved: false,
              });
              outboxResult.conflictsRecorded++;
              continue;
            }
          }
        }

        const opOriginServer = op.originServerId ?? staged.outboxOriginServerId;
        const requiresServerConfirmation = Boolean(opOriginServer && currentServerId && opOriginServer !== currentServerId);
        if (requiresServerConfirmation) outboxResult.awaitingServerConfirmation++;

        const sanitizedOpRecord = op.record
          ? sanitizeRestoredTimerRecord(quietRestoredAlarm(op.record, localRec), nowMs).record
          : undefined;
        const restoredOp: OutboxOp = {
          opId: op.opId,
          recordId: op.recordId,
          operation: op.operation,
          ...(sanitizedOpRecord ? { record: sanitizedOpRecord } : {}),
          baseRev: op.baseRev,
          createdAt: op.createdAt,
          attempts: 0,
          originServerId: opOriginServer,
          originUserId: op.originUserId ?? staged.outboxOriginUserId,
          originWorkspaceId: opWs,
          originDeviceId: op.originDeviceId ?? null,
          referencedBlobHashes: op.referencedBlobHashes ?? [],
          restoredFromBackupAt: now,
          ...(requiresServerConfirmation ? { requiresServerConfirmation: true } : {}),
        };
        opsToPut.push(restoredOp);
        writtenOutboxOpIds.push(op.opId);
        checkpoint.addedOutboxOpIds!.push(op.opId);
        outboxResult.restored++;

        for (const h of restoredOp.referencedBlobHashes ?? []) {
          const presentBlob = await db.blobs.get(h);
          if (presentBlob) {
            if (presentBlob.synced) blobsToMarkUnsynced.add(h);
          } else {
            missingDepSet.add(h);
          }
        }

        // If `records` wasn't restored or didn't contain this pending record yet, keep local DB consistent with the pending op.
        if (sanitizedOpRecord && (!localRec || recordOrder(sanitizedOpRecord, localRec) > 0)) {
          await db.records.put(sanitizedOpRecord);
          if (!writtenById.has(sanitizedOpRecord.id)) {
            written.push(sanitizedOpRecord);
            writtenById.set(sanitizedOpRecord.id, sanitizedOpRecord);
          }
        }
      }

      if (opsToPut.length) await db.outbox.bulkPut(opsToPut);
      if (conflictsToPut.length) await db.syncConflicts.bulkPut(conflictsToPut);
      for (const h of blobsToMarkUnsynced) {
        const b = await db.blobs.get(h);
        if (b && b.synced) await db.blobs.put({ ...b, synced: false });
      }
      outboxResult.missingAttachmentDeps = missingDepSet.size;
      if (outboxResult.conflictsRecorded > 0) {
        warnings.push(`${outboxResult.conflictsRecorded} pending offline operation(s) conflicted with newer local changes or deletions and were saved to Sync Conflicts for review.`);
      }
      if (outboxResult.awaitingAlarmReview) {
        warnings.push(`${outboxResult.awaitingAlarmReview} unsent alarm change(s) are held for your review in Settings → 3-Mode Sync & Storage. Nothing was switched on or sent.`);
      }
    }

    // Prompt 1.12: restore stopwatches & pinned zones inside the same atomic planner transaction.
    if (restoreNativeState && staged.nativeState) {
      const prevSw = (await db.settings.get(DEVICE_STOPWATCH_ID)) as unknown as PersistedStopwatchDoc | undefined;
      checkpoint.previousStopwatches = prevSw ? structuredClone(prevSw) : null;
      const reconstructed = buildRestoredStopwatchDoc(staged.nativeState.section, prevSw, mode, nowMs);
      clockSkewClamped = reconstructed.clockSkewClamped;
      for (const w of reconstructed.warnings) warnings.push(w);
      await db.settings.put(reconstructed.doc as unknown as AppSettings);
      stopwatchesRestored = true;
    }

    const patch: Partial<AppSettings> = { ...buildSettingsPatch(staged.settings, current, requested), ...connectionPatch };
    for (const key of Object.keys(patch) as Array<keyof AppSettings>) {
      if (JSON.stringify(patch[key]) === JSON.stringify(current[key])) delete patch[key];
    }
    settingsKeysChanged = Object.keys(patch).sort();
    for (const key of settingsKeysChanged as Array<keyof AppSettings>) {
      (checkpoint.previousSettings as Record<string, unknown>)[key] = current[key];
    }
    checkpoint.restoredSettings = patch;
    const dataChanged = written.length > 0 || attachments.added > 0 || writtenOutboxOpIds.length > 0 || stopwatchesRestored;
    if (settingsKeysChanged.length || dataChanged) {
      const next = mergeSettingsObject(current, {
        ...patch,
        // Restored records and attachments are reconciled with the server at the next sync (PD-003).
        ...(dataChanged ? { restoredFromBackupAt: now, onboardingCompleted: true } : {}),
      });
      expectedSettings = Object.fromEntries(settingsKeysChanged.map(key => [key, next[key as keyof AppSettings]]));
      await db.settings.put(next);
    }
    if (written.length || settingsKeysChanged.length || writtenOutboxOpIds.length || stopwatchesRestored) {
      await db.settings.put(checkpoint as unknown as AppSettings);
      checkpointCreatedAt = now;
    }
    if (needsPostCommitSteps && dataChanged) {
      const journal: RestoreRecoveryJournal = {
        id: RESTORE_JOURNAL_ID,
        restoreId,
        startedAt,
        updatedAt: now,
        phase: requested.has('music_data') ? 'music_merge' : 'native_reconcile',
        mode,
        categories: [...requested],
        checkpointCreatedAt,
        completedSteps: ['planner_commit'],
        lastError: null,
      };
      await db.settings.put(journal as unknown as AppSettings);
    }
  });

  const updateJournal = async (patch: Partial<RestoreRecoveryJournal>) => {
    try {
      const existing = (await db.settings.get(RESTORE_JOURNAL_ID)) as unknown as RestoreRecoveryJournal | undefined;
      if (!existing || existing.restoreId !== restoreId) return;
      await db.settings.put({ ...existing, ...patch, updatedAt: new Date().toISOString() } as unknown as AppSettings);
    } catch {
      // non-fatal
    }
  };

  for (const category of requested) {
    if (skipped.some(entry => entry.id === category)) continue;
    if (DATA_RESTORE_CATEGORIES.has(category) || category === 'connections') continue;
    if (!preview.settings.some(entry => entry.id === category && entry.keysInBackup > 0)) {
      skipped.push({ id: category, reason: 'The backup has no settings in this category.' });
    }
  }
  if (requested.has('records') && !hasPlannerRecords) skipped.push({ id: 'records', reason: 'The backup contains no records.' });
  if (records.unauthorized) warnings.push(`${records.unauthorized} records were skipped because their account, ownership, or workspace could not be verified.`);
  if (requested.has('workspaces') && staged.targetUserId) {
    skipped.push({ id: 'workspaces', reason: 'Workspace assignments are managed by the signed-in server.' });
  }

  // Prompt 1.8: music history and ratings live in the music database and merge after the planner transaction.
  let musicData: MusicRestoreResult | null = null;
  const verificationProblems: string[] = [];
  if (requested.has('music_data')) {
    const section = staged.music;
    const totalMusicItems = section
      ? section.section.listeningEvents.length +
        section.section.ratings.length +
        section.section.deviceRatings.length +
        (section.section.smartPlaylists?.length ?? 0) +
        (section.section.savedQueues?.length ?? 0) +
        (section.section.trackAnnotations?.length ?? 0) +
        (section.section.excludedDuplicates?.length ?? 0)
      : 0;
    if (!section || totalMusicItems === 0) {
      skipped.push({ id: 'music_data', reason: 'The backup contains no music listening history or ratings.' });
    } else {
      try {
        const musicBackup = await import('./musicBackup');
        const settingsNow = await getOrInitSettings();
        musicData = await musicBackup.applyMusicBackupSection(section, settingsNow);
        if (musicData.skippedOtherAccount) warnings.push(`${musicData.skippedOtherAccount} music entr${musicData.skippedOtherAccount === 1 ? 'y' : 'ies'} from another account were not restored.`);
        warnings.push('Music history and ratings were merged with this device. Undo restore does not remove them; earlier ratings stay in each song\'s rating history.');
        if (musicData.missingAfterRestore) {
          verificationProblems.push(`${musicData.missingAfterRestore} restored music entr${musicData.missingAfterRestore === 1 ? 'y' : 'ies'} did not read back from the music database.`);
        }
        await updateJournal({ phase: 'native_reconcile', completedSteps: ['planner_commit', 'music_merge'] });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Music database restore failed.';
        await updateJournal({ phase: 'failed', lastError: msg });
        throw err;
      }
    }
  }

  // Prompt 1.12: post-restore native alarm, timer, stopwatch & permission reconciliation.
  let nativeStateOutcome: NativeStateRestoreOutcome | null = null;
  if (restoreNativeState || written.some(r => r.type === 'alarm' || r.type === 'timer')) {
    nativeStateOutcome = await reconcileNativeStateAfterRestore({
      writtenRecords: written,
      stopwatchesRestored,
      clockSkewClamped,
      expiredTimersMarkedDone,
      pausedTimersPreserved,
      missingCustomSoundBlobs: staged.nativeState?.missingCustomSoundBlobHashes ?? [],
      nowMs,
    });
    for (const w of nativeStateOutcome.warnings) {
      if (!warnings.includes(w)) warnings.push(w);
    }
    await updateJournal({ phase: 'verify', completedSteps: ['planner_commit', 'music_merge', 'native_reconcile'] });
  }

  // Verify by reading back what was written.
  if (written.length) {
    const stored = await db.records.bulkGet(written.map(record => record.id));
    const wrong = stored.filter((record, index) => !record || !sameRecord(record, written[index])).length;
    if (wrong) verificationProblems.push(`${wrong} restored record(s) did not read back as written.`);
  }
  if (writtenOutboxOpIds.length) {
    const storedOps = await db.outbox.bulkGet(writtenOutboxOpIds);
    const missingOps = storedOps.filter(op => !op).length;
    if (missingOps) verificationProblems.push(`${missingOps} restored pending outbox operation(s) did not read back as written.`);
  }
  if (attachments.added) {
    const blobs = await db.blobs.bulkGet(selectedAttachments.map(blob => blob.hash));
    const absent = blobs.filter(blob => !blob).length;
    if (absent) verificationProblems.push(`${absent} restored attachment(s) are not present.`);
  }
  if (written.some(r => r.type === 'music_artwork_override') && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('planaday:artwork-restored'));
  }
  if (settingsKeysChanged.length) {
    const after = await db.settings.get('app-settings');
    const differs = settingsKeysChanged.filter(key =>
      JSON.stringify(after?.[key as keyof AppSettings]) !== JSON.stringify(expectedSettings[key as keyof AppSettings]));
    if (differs.length) verificationProblems.push(`${differs.length} restored setting(s) did not read back as written.`);
  }

  const finishedAt = new Date().toISOString();
  const verified = verificationProblems.length === 0;
  if (verified) {
    await db.settings.delete(RESTORE_JOURNAL_ID).catch(() => undefined);
  } else {
    await updateJournal({ phase: 'failed', lastError: verificationProblems.join(' ') });
  }

  const categoriesRestored = [...requested].filter(category => !skipped.some(entry => entry.id === category));
  const finalOutbox = outboxBox.value;
  await saveDevicePrefs({
    lastRestoreAt: finishedAt,
    lastRestoreVerified: verified,
    lastRestoreSummary: `${records.added + records.updated + records.replaced} record(s), ${attachments.added} attachment(s)${finalOutbox ? `, ${finalOutbox.restored} outbox op(s)` : ''}`,
  }).catch(() => undefined);

  return {
    ok: verified,
    mode,
    startedAt,
    finishedAt,
    categoriesRestored,
    categoriesSkipped: skipped,
    records,
    revisionsAdded,
    timeLedgerAdded,
    attachments,
    musicData,
    outbox: finalOutbox,
    nativeState: nativeStateOutcome,
    settingsKeysChanged,
    credentials: preview.credentials.includedInBackup
      ? 'The backup contained credential fields from an older release. They were ignored; this device kept its own sign-in.'
      : 'Backups never contain credentials. This device kept its own sign-in.',
    connection: connectionOutcome,
    invalidEntryCount: preview.invalidEntryCount,
    invalidEntries: preview.invalidEntries,
    warnings,
    verified,
    verificationProblems,
    checkpointCreatedAt,
  };
}

/**
 * Validate a backup archive without modifying user records or settings, and record a separate
 * verification receipt in device-local preferences (distinguishing creation from verification).
 */
export async function verifyBackupArchive(
  file: Blob,
  options: { maxExpandedBytes?: number; recordReceipt?: boolean } = {}
): Promise<BackupVerificationResult> {
  const verifiedAt = new Date().toISOString();
  const problems: string[] = [];
  const prepared = await prepareBackupRestore(file, { maxExpandedBytes: options.maxExpandedBytes });
  const p = prepared.preview;
  if (p.fileKind === 'zip' && p.integrity.manifestPresent && !p.integrity.dataDigestVerified && !p.integrity.legacyDigest) {
    problems.push('Backup data checksum was not verified.');
  }
  if (p.attachments.missing > 0) {
    problems.push(`${p.attachments.missing} listed attachment(s) are missing from the archive.`);
  }
  if (p.attachments.invalid > 0) {
    problems.push(`${p.attachments.invalid} attachment(s) failed checksum or size verification.`);
  }
  if (p.invalidEntryCount > 0) {
    problems.push(`${p.invalidEntryCount} invalid entry/entries found inside backup data.`);
  }
  if (!p.canRestore) {
    problems.push(p.blockingReason ?? 'Backup contains no restorable data.');
  }
  const ok = problems.length === 0;
  if (options.recordReceipt !== false && ok) {
    await saveDevicePrefs({
      lastVerifiedBackupAt: verifiedAt,
      lastVerifiedBackupSummary: `${p.fileKind.toUpperCase()} · ${p.records.valid} record(s), ${p.attachments.included} attachment(s)${p.outbox ? `, ${p.outbox.valid} outbox op(s)` : ''}`,
    }).catch(() => undefined);
  }
  return {
    ok,
    verifiedAt,
    fileKind: p.fileKind,
    formatVersion: p.formatVersion,
    manifestVersion: p.manifestVersion,
    appVersion: p.appVersion,
    schemaVersion: p.schemaVersion,
    dataDigestVerified: p.integrity.dataDigestVerified,
    attachmentsVerified: p.integrity.attachmentsVerified,
    missingAttachments: p.attachments.missing,
    invalidAttachments: p.attachments.invalid,
    recordCount: p.records.valid,
    outboxOpCount: p.outbox?.valid ?? 0,
    nativeStateIncluded: Boolean(p.nativeState),
    warnings: p.warnings,
    problems,
  };
}

export async function getPendingRestoreJournal(): Promise<RestoreRecoveryJournal | null> {
  const doc = (await db.settings.get(RESTORE_JOURNAL_ID)) as unknown as RestoreRecoveryJournal | undefined;
  return doc && doc.id === RESTORE_JOURNAL_ID ? doc : null;
}

export async function clearRestoreJournal(): Promise<void> {
  await db.settings.delete(RESTORE_JOURNAL_ID);
}

export async function restoreBackupFile(file: Blob, selection: RestoreSelection & { maxExpandedBytes?: number } = {}): Promise<{ preview: BackupPreview; report: RestoreReport }> {
  const prepared = await prepareBackupRestore(file, { maxExpandedBytes: selection.maxExpandedBytes });
  if (!prepared.preview.canRestore) throw new RestoreError(prepared.preview.blockingReason ?? 'This backup cannot be restored.', 'NOTHING_TO_RESTORE');
  return { preview: prepared.preview, report: await applyBackupRestore(prepared, selection) };
}

// ---------------------------------------------------------------- undo

export async function getRestoreCheckpointSummary(): Promise<{ createdAt: string; replacedRecords: number; addedRecords: number; settingsKeys: number } | null> {
  const checkpoint = await db.settings.get(RESTORE_CHECKPOINT_ID) as unknown as RestoreCheckpoint | undefined;
  if (!checkpoint) return null;
  return {
    createdAt: checkpoint.createdAt,
    replacedRecords: checkpoint.replacedRecords.length,
    addedRecords: checkpoint.addedRecords.length,
    settingsKeys: Object.keys(checkpoint.previousSettings).length,
  };
}

/**
 * Undo the most recent restore through the normal save paths, so the result syncs like any other edit.
 * Records changed after the restore are left alone. Added records go to Trash (recoverable), never hard-deleted.
 */
export async function undoLastRestore(): Promise<{ recordsReverted: number; recordsTrashed: number; settingsReverted: string[]; skippedChangedSince: number }> {
  const end = beginBackupRestore();
  try {
    return await undoRestoreCheckpoint();
  } finally {
    end();
  }
}

async function undoRestoreCheckpoint(): Promise<{ recordsReverted: number; recordsTrashed: number; settingsReverted: string[]; skippedChangedSince: number }> {
  const checkpoint = await db.settings.get(RESTORE_CHECKPOINT_ID) as unknown as RestoreCheckpoint | undefined;
  if (!checkpoint) throw new RestoreError('There is no restore to undo on this device.', 'NO_CHECKPOINT');
  const { updateRecord } = await import('./repository');
  const settings = await getOrInitSettings();
  let recordsReverted = 0;
  let recordsTrashed = 0;
  let skippedChangedSince = 0;
  const changes = [
    ...checkpoint.replacedRecords.map(entry => ({ id: entry.previous.id, expected: entry.expectedStamp, previous: entry.previous })),
    ...checkpoint.addedRecords.map(entry => ({ id: entry.id, expected: entry.expectedStamp, previous: undefined })),
  ];
  for (const { id, expected, previous } of changes) {
    const current = await db.records.get(id);
    if (!expected || !current || await recordStamp(current) !== expected) {
      skippedChangedSince++;
      continue;
    }
    let matched = false;
    const updated = await updateRecord(id, latest => {
      if (!sameRecord(latest, current)) return latest;
      matched = true;
      if (latest.type === 'music_artist_credit') {
        const active = readArtistCreditRecord(latest.payload);
        if (!active) return latest;
        const before = readArtistCreditRecord(previous?.payload);
        const stamp = { changedAt: Math.max(Date.now(), active.changedAt + 1), changeId: createId('credit') };
        const reset = active.kind === 'preference' ? { ...active, policy: LEGACY_ARTIST_POLICY } :
          { ...active, credits: null, previousCredits: active.credits };
        const reverted = before ?? reset;
        const encoded = reverted.kind === 'preference'
          ? { ...reverted, policy: encodeArtistCreditPolicy(reverted.policy) }
          : reverted;
        return { ...latest, payload: { ...encoded, ...stamp } };
      }
      return previous ? { ...previous, rev: latest.rev, deviceId: latest.deviceId }
        : { ...latest, deletedAt: new Date().toISOString() };
    }, current.type === 'music_artist_credit' ? { skipUndo: true, skipOutbox: !settings.signedInUserId } : undefined);
    if (!matched || !updated) skippedChangedSince++;
    else if (previous || current.type === 'music_artist_credit') recordsReverted++;
    else recordsTrashed++;
  }
  const revert: Partial<AppSettings> = {};
  await db.transaction('rw', [db.settings, db.outbox], async () => {
    const latest = await db.settings.get(RESTORE_CHECKPOINT_ID) as unknown as RestoreCheckpoint | undefined;
    if (latest?.createdAt !== checkpoint.createdAt) return;
    if (Array.isArray(checkpoint.addedOutboxOpIds) && checkpoint.addedOutboxOpIds.length > 0) {
      await db.outbox.bulkDelete(checkpoint.addedOutboxOpIds);
    }
    if (checkpoint.previousStopwatches !== undefined) {
      if (checkpoint.previousStopwatches === null) {
        await db.settings.delete(DEVICE_STOPWATCH_ID);
      } else {
        await db.settings.put(checkpoint.previousStopwatches as unknown as AppSettings);
      }
    }
    const current = await getOrInitSettings();
    for (const key of Object.keys(checkpoint.previousSettings) as Array<keyof AppSettings>) {
      const category = SETTINGS_KEY_CLASS[key];
      if (category === 'secret' || category === 'device' ||
          (category === 'connections' && key !== 'syncPolicy') || (category === 'workspaces' && current.signedInUserId)) {
        skippedChangedSince++;
        continue;
      }
      if (JSON.stringify(current[key]) !== JSON.stringify(checkpoint.restoredSettings[key])) {
        skippedChangedSince++;
        continue;
      }
      (revert as Record<string, unknown>)[key] = checkpoint.previousSettings[key];
    }
    if (Object.keys(revert).length) await db.settings.put(mergeSettingsObject(current, revert));
    await db.settings.delete(RESTORE_CHECKPOINT_ID);
    await db.settings.delete(RESTORE_JOURNAL_ID);
  });
  if (checkpoint.previousStopwatches !== undefined) {
    const { loadStopwatches } = await import('./stopwatchService');
    await loadStopwatches().catch(() => undefined);
  }
  if ((recordsReverted > 0 || recordsTrashed > 0) && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('planaday:artwork-restored'));
  }
  return { recordsReverted, recordsTrashed, settingsReverted: Object.keys(revert).sort(), skippedChangedSince };
}

export const RESTORE_CHECKPOINT_KEY = RESTORE_CHECKPOINT_ID;
export const RESTORE_JOURNAL_KEY = RESTORE_JOURNAL_ID;
