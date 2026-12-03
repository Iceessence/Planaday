import { strToU8, zip, zipSync } from 'fflate';
import { PLANADAY_RELEASE } from './releaseInfo';
import { blobToArrayBuffer, db, getOrInitSettings, mergeSettingsObject, sha256Hex } from './db';
import { restoreBackupFile, type RestoreCategory, type RestoreReport } from './restore';
import type { AppSettings, LifeRecord, RevisionRecord, TimeLedgerEntry } from './types';

export interface DayplanaBackupPayload {
  format: 'dayplana-backup-v2';
  appVersion?: string;
  schemaVersion?: number;
  exportedAt: string;
  /** Where the backup was made (no device identifiers). Added in 5.0.12. */
  exportedFrom?: { platform: string };
  settings: AppSettings;
  records: LifeRecord[];
  revisions: RevisionRecord[];
  timeLedger: TimeLedgerEntry[];
  blobsMeta: Array<{ hash: string; mimeType: string; name: string; size: number; createdAt: string }>;
  /** Prompt 1.8: music listening history, ratings, attribution, migration state and pending music changes. */
  musicData?: unknown;
}

export interface BackupIntegrityManifest {
  formatVersion: 3;
  appVersion: string;
  schemaVersion: number;
  exportedAt: string;
  recordCount: number;
  revisionCount: number;
  blobCount: number;
  /** Prompt 1.8: counts of the music section (absent in older backups). */
  musicEventCount?: number;
  musicRatingCount?: number;
  dataSha256: string;
  blobChecksums: Record<string, { size: number; mimeType: string; name: string }>;
}

function currentPlatform(): string {
  if (typeof window === 'undefined') return 'web';
  const w = window as unknown as { Capacitor?: { getPlatform?(): string }; dayplanaDesktop?: { platform?: string } };
  const native = w.Capacitor?.getPlatform?.();
  if (native === 'android' || native === 'ios') return native;
  if (w.dayplanaDesktop) return w.dayplanaDesktop.platform === 'win32' ? 'windows' : 'desktop';
  return 'web';
}

async function readBackupSnapshot() {
  const initialized = await getOrInitSettings();
  const [settings, records, revisions, timeLedger, blobs] = await db.transaction('r', [db.settings, db.records, db.revisions, db.timeLedger, db.blobs], () => Promise.all([
    db.settings.get('app-settings'),
    db.records.toArray(),
    db.revisions.toArray(),
    db.timeLedger.toArray(),
    db.blobs.toArray(),
  ]));
  if (!settings) throw new Error('Settings unavailable during backup');

  const payload: DayplanaBackupPayload = {
    format: 'dayplana-backup-v2',
    appVersion: PLANADAY_RELEASE.version,
    schemaVersion: PLANADAY_RELEASE.indexedDbSchemaVersion,
    exportedAt: new Date().toISOString(),
    exportedFrom: { platform: currentPlatform() },
    settings: { ...mergeSettingsObject(initialized, settings), syncAuthToken: undefined, aiApiKey: '', ntfyPushUrl: '',
      credentialRefs: undefined, credentialRotatedAt: undefined, legacySignInMayBeExposed: undefined,
      legacyNotificationMayBeExposed: undefined,
      entitlement: settings.entitlement ? { ...settings.entitlement, purchaseToken: undefined } : undefined },
    records,
    revisions,
    timeLedger,
    blobsMeta: blobs.map((b) => ({
      hash: b.hash,
      mimeType: b.mimeType,
      name: b.name,
      size: b.size,
      createdAt: b.createdAt,
    })),
  };

  // The music database is separate from the planner database; its module loads on demand.
  try {
    const { exportMusicBackupSection } = await import('./musicBackup');
    payload.musicData = await exportMusicBackupSection();
  } catch (err) {
    console.warn('Music history could not be added to this backup', err);
  }

  return { payload, blobs };
}

export async function exportFullJsonBackup(): Promise<string> {
  return JSON.stringify((await readBackupSnapshot()).payload, null, 2);
}

/**
 * 1-click full ZIP export including ALL records, revisions, time ledger, settings,
 * binary blobs, AND a verified SHA-256 integrity manifest (Phase 1 / PF-42).
 */
export async function exportFullZipBackup(): Promise<Blob> {
  const { payload: parsed, blobs } = await readBackupSnapshot();
  const jsonText = JSON.stringify(parsed, null, 2);
  const dataBytes = strToU8(jsonText);
  const dataSha256 = await sha256Hex(
    dataBytes.buffer.slice(dataBytes.byteOffset, dataBytes.byteOffset + dataBytes.byteLength) as ArrayBuffer
  );

  const files: Record<string, Uint8Array> = {
    'dayplana-data.json': dataBytes,
  };
  const blobChecksums: BackupIntegrityManifest['blobChecksums'] = {};

  for (const b of blobs) {
    const ab = b.data
      ? await blobToArrayBuffer(b.data)
      : b.blob
        ? await blobToArrayBuffer(b.blob)
        : new ArrayBuffer(0);
    files[`blobs/${b.hash}`] = new Uint8Array(ab);
    blobChecksums[b.hash] = { size: ab.byteLength, mimeType: b.mimeType, name: b.name };
  }

  const manifest: BackupIntegrityManifest = {
    formatVersion: 3,
    appVersion: PLANADAY_RELEASE.version,
    schemaVersion: PLANADAY_RELEASE.indexedDbSchemaVersion,
    exportedAt: parsed.exportedAt,
    recordCount: parsed.records.length,
    revisionCount: parsed.revisions.length,
    blobCount: blobs.length,
    musicEventCount: (parsed.musicData as { listeningEvents?: unknown[] } | undefined)?.listeningEvents?.length,
    musicRatingCount: (parsed.musicData as { ratings?: unknown[] } | undefined)?.ratings?.length,
    dataSha256,
    blobChecksums,
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

  const zipped = typeof Worker === 'undefined'
    ? zipSync(files, { level: 6 })
    : await new Promise<Uint8Array>((resolve, reject) => zip(files, { level: 6 }, (error, bytes) => error ? reject(error) : resolve(bytes)));
  return new Blob([zipped.slice()], { type: 'application/zip' });
}

/** Settings-only import: appearance, planner preferences and module layout. Never records or connections. */
export const PREFERENCE_RESTORE_CATEGORIES: RestoreCategory[] = ['appearance', 'preferences', 'modules'];

/**
 * Compatibility wrapper over the staged restore (Prompt 1.6). Uses the safe defaults: records merge without
 * overwriting newer local copies, and connection, integration, notification and credential settings are kept.
 */
export async function importJsonBackup(
  jsonText: string,
  options: { queueForSyncReconcile?: boolean; preferencesOnly?: boolean } = {}
): Promise<{ importedRecords: number; report: RestoreReport }> {
  const { report } = await restoreBackupFile(new Blob([jsonText], { type: 'application/json' }), {
    categories: options.preferencesOnly ? PREFERENCE_RESTORE_CATEGORIES : undefined,
    queueForSyncReconcile: options.queueForSyncReconcile,
  });
  return { importedRecords: report.records.added + report.records.updated + report.records.replaced, report };
}

export async function importZipBackup(
  zipFile: Blob,
  options: { maxExpandedBytes?: number; preferencesOnly?: boolean } = {}
): Promise<{ importedRecords: number; importedBlobs: number; verifiedIntegrity: boolean; missingBlobs: string[]; report: RestoreReport }> {
  const { preview, report } = await restoreBackupFile(zipFile, {
    categories: options.preferencesOnly ? PREFERENCE_RESTORE_CATEGORIES : undefined,
    maxExpandedBytes: options.maxExpandedBytes,
  });
  const verifiedIntegrity = !options.preferencesOnly && preview.integrity.dataDigestVerified &&
    preview.attachments.missing === 0 && preview.attachments.invalid === 0;
  return {
    importedRecords: report.records.added + report.records.updated + report.records.replaced,
    importedBlobs: report.attachments.added + report.attachments.alreadyPresent,
    verifiedIntegrity,
    missingBlobs: preview.attachments.missingIds,
    report,
  };
}

export function sanitizeDownloadFilename(rawName: string, fallback = 'planaday-export.txt'): string {
  const cleaned = rawName
    .replace(/[\r\n\t]/g, ' ')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim()
    .slice(0, 140);
  return cleaned || fallback;
}

export interface DownloadFileOptions {
  filename: string;
  content: Blob | string | Uint8Array;
  mimeType?: string;
}

/**
 * PD-008: Typed named-argument file download helper so filename and content can NEVER be swapped.
 */
export function downloadFile({ filename, content, mimeType = 'application/octet-stream' }: DownloadFileOptions): {
  filename: string;
  mimeType: string;
  sizeBytes: number;
} {
  const safeName = sanitizeDownloadFilename(filename);
  let blob: Blob;
  if (content instanceof Blob) {
    blob = content;
  } else if (content instanceof Uint8Array) {
    blob = new Blob([content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) as ArrayBuffer], {
      type: mimeType,
    });
  } else {
    blob = new Blob([content], { type: mimeType });
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { filename: safeName, mimeType: blob.type || mimeType, sizeBytes: blob.size };
}

/**
 * Legacy positional wrapper preserved for existing callers: (content, filename, mime).
 * Prefer `downloadFile({ filename, content, mimeType })` for all callers!
 */
export function triggerBrowserDownload(blobOrText: Blob | string, filename: string, mime = 'application/json') {
  return downloadFile({ filename, content: blobOrText, mimeType: mime });
}

/**
 * Direct disk folder backup for Offline Computer Mode (Chromium File System Access API with clean fallback).
 */
export async function saveDirectToDiskFolder(): Promise<{ ok: boolean; filename: string; method: 'fs-access' | 'download' }> {
  const zipBlob = await exportFullZipBackup();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const filename = `planaday-backup-${stamp}.zip`;

  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: string }) => Promise<{
      getFileHandle: (name: string, opts: { create: boolean }) => Promise<{
        createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
      }>;
    }>;
  };

  if (typeof win.showDirectoryPicker === 'function') {
    const dir = await win.showDirectoryPicker({ mode: 'readwrite' });
    const fileHandle = await dir.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(zipBlob);
    await writable.close();
    return { ok: true, filename, method: 'fs-access' };
  }

  downloadFile({ filename, content: zipBlob, mimeType: 'application/zip' });
  return { ok: true, filename, method: 'download' };
}

export function recordsToCsv(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
  opts: { neutralizeFormulas?: boolean } = {}
): string {
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (opts.neutralizeFormulas && /^[=+\-@\t\r]/.test(s)) {
      s = `'${s}`;
    }
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n');
}
