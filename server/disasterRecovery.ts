// Prompt 1.12 (S24.08, section 23): combined server disaster recovery.
//
// A combined backup set is one directory that holds a consistent SQLite snapshot (taken with SQLite's online backup API,
// never a raw copy of a live database), every attachment file with its metadata sidecar, and a manifest that ties them
// together with SHA-256 digests, the server identity and sync epoch, a reference audit and the configuration and key
// dependencies that are deliberately not inside the backup. The set is assembled in a staging directory and published
// by a single rename after everything has been verified, so a failure at any point leaves the previous valid set as the
// newest one.
//
// Restoring never overwrites a database. It verifies the set, refuses a target that already holds a database, writes a
// journal first, places verified attachments, then verifies and publishes the database last. A server refuses to start
// while that journal exists, so an interrupted restore can never come up as a new, empty server with a new identity.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { constants as fsConstants, createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

export const COMBINED_BACKUP_FORMAT = 'planaday-server-backup';
export const COMBINED_BACKUP_FORMAT_VERSION = 1;
export const DATABASE_FILE = 'dayplana.sqlite';
export const RESTORE_JOURNAL_FILE = '.planaday-restore.json';
export const COMBINED_DIRECTORY = 'combined';
const SET_NAME_RE = /^planaday-server-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-[a-f0-9-]{36}$/;
const STAGING_RE = /^\.staging-planaday-server-[a-f0-9-]{36}$/;
const BLOB_FILE_RE = /^([a-f0-9]{12,128})\.bin$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
/** Environment variables whose presence (never value) describes how the server was configured. */
export const RECORDED_ENVIRONMENT = [
  'PLANADAY_AUTH_REQUIRED', 'PLANADAY_ALLOWED_ORIGINS', 'PLANADAY_REQUIRE_EXISTING_DB', 'PLANADAY_ROTATION_TLS_PROXY_IP',
  'PLANADAY_PUSH_KEY_FILE', 'PLANADAY_PUSH_TRANSPORT', 'PLANADAY_NAVIDROME_ORIGINS', 'PLANADAY_HOME_ASSISTANT_ORIGINS',
  'PLANADAY_ALLOWED_OUTBOUND_HOSTS', 'PLANADAY_GPU_URL', 'PLANADAY_GPU_INTERNAL_TOKEN', 'PLANADAY_OWNER_TOKEN',
  'PLANADAY_ALLOW_INSECURE_HTTP', 'NTFY_PUSH_URL', 'NTFY_ACCESS_TOKEN', 'TZ', 'PORT', 'HOST', 'DATA_DIR',
] as const;

export class DisasterRecoveryError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = 'DisasterRecoveryError';
  }
}

/** File-system refusals that mean "this user may not do that here", as opposed to missing or damaged data. */
const ACCESS_ERROR_CODES = new Set(['EACCES', 'EPERM', 'EROFS']);

export function isAccessError(error: unknown): boolean {
  return ACCESS_ERROR_CODES.has(String((error as NodeJS.ErrnoException | null)?.code ?? ''));
}

function currentUser(): string {
  return typeof process.getuid === 'function' ? `uid ${process.getuid()}` : 'this user';
}

/**
 * Prompt 1.12 recovery correction: a permission problem is reported as one, with what to do, instead of looking like
 * missing or damaged data. The recovery commands must run as the user that owns the data directory: the `user:` of the
 * compose file (3000:3000 in the published Dockge stack), e.g. `docker run --user 3000:3000 …`.
 */
export function accessDenied(what: string, error: unknown): DisasterRecoveryError {
  const readOnly = (error as NodeJS.ErrnoException | null)?.code === 'EROFS';
  return new DisasterRecoveryError(
    readOnly
      ? `${what} is on a read-only mount. Restore into writable storage; the backup itself may stay read-only.`
      : `${what} is not accessible to ${currentUser()}. Run the recovery command as the user that owns the Planaday data (the compose file's user, for example docker run --user 3000:3000).`,
    readOnly ? 'READ_ONLY_TARGET' : 'PERMISSION_DENIED',
  );
}

export interface CombinedBlobEntry {
  hash: string;
  size: number;
  /** SHA-256 of the bytes. Equals `hash` for content-addressed blobs; legacy identifiers carry their measured digest. */
  sha256: string;
  mimeType: string;
  name: string;
  sidecar: boolean;
}

export interface CombinedBackupManifest {
  format: typeof COMBINED_BACKUP_FORMAT;
  formatVersion: typeof COMBINED_BACKUP_FORMAT_VERSION;
  appVersion: string;
  createdAt: string;
  serverId: string;
  syncEpoch: number;
  stats: { records: number; activeRecords: number; seq: number; appliedOps: number; users: number; deviceTokens: number; workspaces: number };
  sqlite: { file: typeof DATABASE_FILE; sizeBytes: number; sha256: string; journalMode: 'delete'; quickCheck: 'ok'; tables: Record<string, number>; migrations: string[] };
  blobs: CombinedBlobEntry[];
  blobBytes: number;
  references: { referenced: number; missing: string[]; corruptedInSource: string[]; unreferenced: number };
  /** True when every attachment the database references was present and verified. */
  complete: boolean;
  blobPlacement: { linked: number; copied: number };
  configuration: {
    layout: { database: string; attachments: string; backups: string };
    environment: Record<string, 'set' | 'unset'>;
    notes: string[];
  };
  encryptionDependencies: Array<{ id: string; description: string; configured: boolean; includedInBackup: false }>;
  secrets: { included: false; note: string };
}

export interface StorageAudit {
  referenced: string[];
  present: string[];
  missing: string[];
  corrupted: string[];
  unreferenced: string[];
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

/** Copy with a digest of exactly the bytes written. The destination is created exclusively and flushed. */
async function copyWithDigest(from: string, to: string): Promise<string> {
  const hash = createHash('sha256');
  const tap = new Transform({ transform(chunk, _enc, done) { hash.update(chunk); done(null, chunk); } });
  await pipeline(createReadStream(from), tap, createWriteStream(to, { flags: 'wx', mode: 0o600, flush: true }));
  return hash.digest('hex');
}

function errnoCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined;
}

/** Hashes a database row's JSON references to attachments: `blob:<sha256>` values and *hash/*blob fields. */
export function referencedBlobHashes(json: string): string[] {
  const out = new Set<string>();
  for (const match of json.matchAll(/blob:([a-f0-9]{64})/gi)) out.add(match[1].toLowerCase());
  for (const match of json.matchAll(/"[A-Za-z_]*(?:[Hh]ash|[Bb]lob)[A-Za-z_]*"\s*:\s*"([a-f0-9]{64})"/g)) out.add(match[1].toLowerCase());
  return [...out];
}

function tableCount(db: DatabaseSync, table: string): number {
  try {
    return Number((db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number } | undefined)?.n ?? 0);
  } catch {
    return 0;
  }
}

function readSnapshotFacts(db: DatabaseSync) {
  const meta = db.prepare('SELECT value FROM sync_meta WHERE key = ?');
  const value = (key: string) => (meta.get(key) as { value?: string } | undefined)?.value;
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>)
    .map(row => row.name);
  const counts = Object.fromEntries(tables.map(name => [name, tableCount(db, name)]));
  let migrations: string[] = [];
  try {
    migrations = (db.prepare('SELECT name FROM server_migrations ORDER BY name').all() as Array<{ name: string }>).map(row => row.name);
  } catch {
    migrations = [];
  }
  const referenced = new Set<string>();
  for (const row of db.prepare('SELECT json_data FROM records WHERE deleted_at IS NULL').iterate() as Iterable<{ json_data: string }>) {
    for (const hash of referencedBlobHashes(row.json_data)) referenced.add(hash);
  }
  for (const table of ['blob_record_refs', 'blob_owners']) {
    if (!tables.includes(table)) continue;
    for (const row of db.prepare(`SELECT hash FROM "${table}"`).all() as Array<{ hash: string }>) {
      if (SHA256_RE.test(String(row.hash).toLowerCase())) referenced.add(String(row.hash).toLowerCase());
    }
  }
  return {
    serverId: String(value('server_id') ?? 'srv_unknown'),
    syncEpoch: Number(value('sync_epoch')) || 1,
    seq: Number(value('seq')) || 0,
    tables: counts,
    migrations,
    activeRecords: Number((db.prepare('SELECT COUNT(*) AS n FROM records WHERE deleted_at IS NULL').get() as { n: number }).n),
    referenced,
  };
}

async function listSourceBlobs(blobsDir: string) {
  const files = await fs.readdir(blobsDir, { withFileTypes: true }).catch(() => []);
  return files.filter(file => file.isFile() && BLOB_FILE_RE.test(file.name)).map(file => file.name.slice(0, -4)).sort();
}

async function readSidecar(blobsDir: string, hash: string): Promise<{ mimeType: string; name: string } | null> {
  try {
    const meta = JSON.parse(await fs.readFile(path.join(blobsDir, `${hash}.json`), 'utf8')) as { mimeType?: unknown; name?: unknown };
    return { mimeType: typeof meta.mimeType === 'string' ? meta.mimeType : 'application/octet-stream', name: typeof meta.name === 'string' ? meta.name : hash };
  } catch {
    return null;
  }
}

/** Read-only consistency audit of a live data directory: database references against attachment bytes. */
export async function auditServerStorage(dataDir: string): Promise<StorageAudit> {
  const databasePath = path.join(dataDir, DATABASE_FILE);
  const blobsDir = path.join(dataDir, 'blobs');
  const db = new DatabaseSync(databasePath, { readOnly: true, timeout: 5000 });
  let referenced: Set<string>;
  try {
    referenced = readSnapshotFacts(db).referenced;
  } finally {
    db.close();
  }
  const present = await listSourceBlobs(blobsDir);
  const corrupted: string[] = [];
  for (const hash of present) {
    if (SHA256_RE.test(hash) && (await sha256File(path.join(blobsDir, `${hash}.bin`))) !== hash) corrupted.push(hash);
  }
  const presentSet = new Set(present);
  return {
    referenced: [...referenced].sort(),
    present,
    missing: [...referenced].filter(hash => !presentSet.has(hash)).sort(),
    corrupted,
    unreferenced: present.filter(hash => !referenced.has(hash)),
  };
}

export async function listCombinedBackups(directory: string): Promise<Array<{ name: string; createdAt: string; complete: boolean; blobCount: number; serverId: string }>> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  const sets = await Promise.all(entries.filter(entry => entry.isDirectory() && SET_NAME_RE.test(entry.name)).map(async entry => {
    try {
      const manifest = JSON.parse(await fs.readFile(path.join(directory, entry.name, 'manifest.json'), 'utf8')) as CombinedBackupManifest;
      return { name: entry.name, createdAt: manifest.createdAt, complete: manifest.complete, blobCount: manifest.blobs.length, serverId: manifest.serverId };
    } catch {
      return null;
    }
  }));
  // Newest first by the recorded creation time (millisecond precision); names only break exact ties.
  return sets.filter((set): set is NonNullable<typeof set> => set !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
}

export interface CreateCombinedBackupOptions {
  /** The live data directory (holds dayplana.sqlite and blobs/). */
  dataDir: string;
  /** Where backup sets are published. Defaults to <dataDir>/blobs/db-backups/combined. */
  directory?: string;
  version: string;
  /** Link unchanged attachment files instead of copying them when the filesystem allows it (default true). */
  linkAttachments?: boolean;
  /** Keep this many app-created sets (default 5). Older sets are removed only after a new one is published. */
  retain?: number;
  environment?: NodeJS.ProcessEnv;
  /** Test hook: called after staging and before publication. */
  beforePublish?: (stagingDir: string) => Promise<void>;
}

export async function createCombinedServerBackup(options: CreateCombinedBackupOptions) {
  const { dataDir, version } = options;
  const env = options.environment ?? process.env;
  const directory = options.directory ?? path.join(dataDir, 'blobs', 'db-backups', COMBINED_DIRECTORY);
  const blobsDir = path.join(dataDir, 'blobs');
  const databasePath = path.join(dataDir, DATABASE_FILE);
  const stamp = new Date().toISOString();
  const id = randomUUID();
  const name = `planaday-server-${stamp.slice(0, 19).replaceAll(':', '-')}-${id}`;
  await fs.mkdir(directory, { recursive: true });

  // Leftovers of an interrupted earlier run are this tool's own staging directories only.
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && STAGING_RE.test(entry.name)) await fs.rm(path.join(directory, entry.name), { recursive: true, force: true });
  }

  const staging = path.join(directory, `.staging-planaday-server-${id}`);
  const localStaging = await fs.mkdtemp(path.join(os.tmpdir(), 'planaday-combined-'));
  await fs.mkdir(path.join(staging, 'blobs'), { recursive: true });
  try {
    // 1. Consistent database snapshot on local storage (SQLite does not open files on network shares).
    const snapshotPath = path.join(localStaging, DATABASE_FILE);
    const source = new DatabaseSync(databasePath, { readOnly: true, timeout: 5000 });
    try {
      await backup(source, snapshotPath);
    } finally {
      source.close();
    }
    const snapshot = new DatabaseSync(snapshotPath);
    let facts: ReturnType<typeof readSnapshotFacts>;
    try {
      snapshot.exec('PRAGMA journal_mode = DELETE');
      const check = snapshot.prepare('PRAGMA quick_check').all() as Array<{ quick_check: string }>;
      if (check.length !== 1 || check[0].quick_check !== 'ok') throw new DisasterRecoveryError('The database snapshot failed its integrity check.', 'SNAPSHOT_CORRUPT');
      facts = readSnapshotFacts(snapshot);
    } finally {
      snapshot.close();
    }
    const sqliteSha256 = await sha256File(snapshotPath);
    const sqliteSize = (await fs.stat(snapshotPath)).size;

    // 2. Attachments. The snapshot was taken first and attachment files are immutable and never deleted, so every
    //    attachment the snapshot references that existed then still exists now. Files added since are harmless extras.
    const sourceHashes = await listSourceBlobs(blobsDir);
    const blobs: CombinedBlobEntry[] = [];
    const corruptedInSource: string[] = [];
    let linked = 0;
    let copied = 0;
    const needBytes = (await Promise.all(sourceHashes.map(hash => fs.stat(path.join(blobsDir, `${hash}.bin`)).then(s => s.size, () => 0))))
      .reduce((sum, size) => sum + size, 0) + sqliteSize;
    let linkingWorks = options.linkAttachments !== false;
    if (!linkingWorks) await assertFreeSpace(staging, needBytes);
    for (const hash of sourceHashes) {
      const from = path.join(blobsDir, `${hash}.bin`);
      const to = path.join(staging, 'blobs', `${hash}.bin`);
      const digest = await sha256File(from);
      if (SHA256_RE.test(hash) && digest !== hash) {
        corruptedInSource.push(hash);
        continue;
      }
      const size = (await fs.stat(from)).size;
      let placed = false;
      if (linkingWorks) {
        try {
          // A hard link shares the immutable bytes. A later quarantine or replacement renames the source entry and
          // leaves this inode, and so this backup's copy, untouched.
          await fs.link(from, to);
          linked++;
          placed = true;
        } catch (error) {
          if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK', 'EACCES', 'ENOSYS'].includes(errnoCode(error) ?? '')) throw error;
          linkingWorks = false;
          await assertFreeSpace(staging, needBytes);
        }
      }
      if (!placed) {
        const written = await copyWithDigest(from, to);
        if (written !== digest) throw new DisasterRecoveryError(`Attachment ${hash.slice(0, 12)} changed while it was copied.`, 'BLOB_COPY_MISMATCH');
        copied++;
      }
      const sidecar = await readSidecar(blobsDir, hash);
      if (sidecar) await fs.copyFile(path.join(blobsDir, `${hash}.json`), path.join(staging, 'blobs', `${hash}.json`), fsConstants.COPYFILE_EXCL);
      blobs.push({ hash, size, sha256: digest, mimeType: sidecar?.mimeType ?? 'application/octet-stream', name: sidecar?.name ?? hash, sidecar: Boolean(sidecar) });
    }

    // 3. Database bytes into the set, verified after the copy.
    if ((await copyWithDigest(snapshotPath, path.join(staging, DATABASE_FILE))) !== sqliteSha256) {
      throw new DisasterRecoveryError('The database copy failed checksum verification.', 'SQLITE_COPY_MISMATCH');
    }

    // Missing: referenced but absent from the server. Damaged files are reported separately as corruptedInSource.
    const presentHashes = new Set([...blobs.map(blob => blob.hash), ...corruptedInSource]);
    const missing = [...facts.referenced].filter(hash => !presentHashes.has(hash)).sort();
    const pushKeyConfigured = Boolean(env.PLANADAY_PUSH_KEY_FILE);
    const manifest: CombinedBackupManifest = {
      format: COMBINED_BACKUP_FORMAT,
      formatVersion: COMBINED_BACKUP_FORMAT_VERSION,
      appVersion: version,
      createdAt: stamp,
      serverId: facts.serverId,
      syncEpoch: facts.syncEpoch,
      stats: {
        records: facts.tables.records ?? 0,
        activeRecords: facts.activeRecords,
        seq: facts.seq,
        appliedOps: facts.tables.applied_ops ?? 0,
        users: facts.tables.auth_users ?? 0,
        deviceTokens: facts.tables.auth_device_tokens ?? 0,
        workspaces: facts.tables.workspaces ?? 0,
      },
      sqlite: { file: DATABASE_FILE, sizeBytes: sqliteSize, sha256: sqliteSha256, journalMode: 'delete', quickCheck: 'ok', tables: facts.tables, migrations: facts.migrations },
      blobs,
      blobBytes: blobs.reduce((sum, blob) => sum + blob.size, 0),
      references: { referenced: facts.referenced.size, missing, corruptedInSource, unreferenced: blobs.filter(blob => !facts.referenced.has(blob.hash)).length },
      complete: missing.length === 0 && corruptedInSource.length === 0,
      blobPlacement: { linked, copied },
      configuration: {
        layout: { database: `/data/${DATABASE_FILE}`, attachments: '/data/blobs', backups: '/data/blobs/db-backups' },
        environment: Object.fromEntries(RECORDED_ENVIRONMENT.map(key => [key, env[key] ? 'set' : 'unset'])),
        notes: [
          'Environment values are not recorded. Recreate the stack from the same compose file and .env.',
          'Accounts, device sign-ins (as hashes), workspaces, shares and the server identity are inside the database.',
        ],
      },
      encryptionDependencies: [{
        id: 'notification-credential-key',
        description: 'The stored notification destination is encrypted with the key in PLANADAY_PUSH_KEY_FILE. Keep that key file with the stack secrets; without it, re-enter the notification address after a restore.',
        configured: pushKeyConfigured,
        includedInBackup: false,
      }],
      secrets: { included: false, note: 'No key files, environment values or plaintext credentials are written to the backup.' },
    };
    await fs.writeFile(path.join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx', mode: 0o600, flush: true });

    const verification = await verifyCombinedServerBackup(staging, { verifyBlobs: false });
    if (!verification.ok) throw new DisasterRecoveryError(`The staged backup failed verification: ${verification.problems.join(' ')}`, 'STAGED_VERIFY_FAILED');
    await options.beforePublish?.(staging);

    // 4. Publication: one rename. Until it happens, the previous set remains the newest valid one.
    const finalPath = path.join(directory, name);
    await fs.rename(staging, finalPath);

    const retain = Math.max(1, options.retain ?? 5);
    const sets = await listCombinedBackups(directory);
    await Promise.allSettled(sets.slice(retain).map(old => fs.rm(path.join(directory, old.name), { recursive: true, force: true })));
    return { name, path: finalPath, manifest };
  } finally {
    await Promise.allSettled([
      fs.rm(staging, { recursive: true, force: true }),
      fs.rm(localStaging, { recursive: true, force: true }),
    ]);
  }
}

async function assertFreeSpace(directory: string, bytes: number) {
  const stats = await fs.statfs(directory).catch(() => null);
  if (!stats) return;
  const free = Number(stats.bavail) * Number(stats.bsize);
  if (free < Math.ceil(bytes * 1.1)) {
    throw new DisasterRecoveryError(`Not enough free space for a full copy (${Math.ceil(bytes / 1048576)} MiB needed, ${Math.floor(free / 1048576)} MiB free). The previous backup is unchanged.`, 'INSUFFICIENT_STORAGE');
  }
}

export interface CombinedVerification {
  ok: boolean;
  problems: string[];
  warnings: string[];
  manifest: CombinedBackupManifest | null;
  /** True when verification could not read the backup because of permissions, not because it is damaged. */
  accessDenied?: boolean;
}

/** Full verification of a backup set: manifest, database digest and integrity, identity and every attachment digest. */
export async function verifyCombinedServerBackup(setDir: string, options: { verifyBlobs?: boolean } = {}): Promise<CombinedVerification> {
  const problems: string[] = [];
  const warnings: string[] = [];
  let manifest: CombinedBackupManifest;
  try {
    manifest = JSON.parse(await fs.readFile(path.join(setDir, 'manifest.json'), 'utf8')) as CombinedBackupManifest;
  } catch (error) {
    if (isAccessError(error)) return { ok: false, problems: [accessDenied('The backup', error).message], warnings, manifest: null, accessDenied: true };
    return { ok: false, problems: ['The backup manifest is missing or unreadable.'], warnings, manifest: null };
  }
  try {
    return await verifyContents(setDir, manifest, options, problems, warnings);
  } catch (error) {
    if (!isAccessError(error)) throw error;
    return { ok: false, problems: [...problems, accessDenied('Part of the backup', error).message], warnings, manifest, accessDenied: true };
  }
}

async function verifyContents(setDir: string, manifest: CombinedBackupManifest, options: { verifyBlobs?: boolean },
  problems: string[], warnings: string[]): Promise<CombinedVerification> {
  if (manifest.format !== COMBINED_BACKUP_FORMAT || manifest.formatVersion !== COMBINED_BACKUP_FORMAT_VERSION) {
    return { ok: false, problems: ['The backup uses a format this version does not recognise.'], warnings, manifest: null };
  }
  const dbPath = path.join(setDir, DATABASE_FILE);
  const stat = await fs.stat(dbPath).catch(() => null);
  if (!stat) {
    problems.push('The database file is missing.');
  } else if (stat.size !== manifest.sqlite.sizeBytes || (await sha256File(dbPath)) !== manifest.sqlite.sha256) {
    problems.push('The database file does not match its recorded checksum.');
  } else {
    const copy = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const check = copy.prepare('PRAGMA quick_check').all() as Array<{ quick_check: string }>;
      if (check.length !== 1 || check[0].quick_check !== 'ok') problems.push('The database failed its integrity check.');
      const facts = readSnapshotFacts(copy);
      if (facts.serverId !== manifest.serverId || facts.syncEpoch !== manifest.syncEpoch) problems.push('The database identity does not match the manifest.');
    } catch (error) {
      if (isAccessError(error)) throw error;
      problems.push('The database could not be opened.');
    } finally {
      copy.close();
    }
  }
  if (options.verifyBlobs !== false) {
    for (const blob of manifest.blobs) {
      const file = path.join(setDir, 'blobs', `${blob.hash}.bin`);
      const blobStat = await fs.stat(file).catch(() => null);
      if (!blobStat) problems.push(`Attachment ${blob.hash.slice(0, 12)} is missing.`);
      else if (blobStat.size !== blob.size || (await sha256File(file)) !== blob.sha256) problems.push(`Attachment ${blob.hash.slice(0, 12)} does not match its checksum.`);
    }
  }
  if (manifest.references.missing.length) warnings.push(`${manifest.references.missing.length} attachment(s) referenced by the database were already missing on the server when this backup was made.`);
  if (manifest.references.corruptedInSource.length) warnings.push(`${manifest.references.corruptedInSource.length} damaged attachment(s) on the server were left out of this backup.`);
  if (manifest.encryptionDependencies.some(dep => dep.configured)) warnings.push('Keep the notification key file (PLANADAY_PUSH_KEY_FILE) with the stack secrets; it is not in the backup.');
  return { ok: problems.length === 0, problems, warnings, manifest };
}

export interface RestoreCombinedOptions {
  setDir: string;
  /** The data directory of the replacement instance. It must not contain a database. */
  targetDataDir: string;
  /** Give the restored copy a new server identity and epoch, for an isolated test copy that existing clients must not
   *  treat as their server. Leave false to recover the same logical server. */
  newIdentity?: boolean;
  /** Test hook: called after each phase is recorded in the journal. */
  afterPhase?: (phase: 'attachments' | 'database') => Promise<void>;
}

export interface RestoreCombinedResult {
  serverId: string;
  syncEpoch: number;
  identityChanged: boolean;
  /** True when this run finished a restore that an earlier, interrupted run had started. */
  resumed: boolean;
  attachments: { restored: number; alreadyPresent: number; quarantined: number };
  records: number;
  warnings: string[];
}

export async function restoreCombinedServerBackup(options: RestoreCombinedOptions): Promise<RestoreCombinedResult> {
  const verification = await verifyCombinedServerBackup(options.setDir);
  if (verification.accessDenied) {
    throw new DisasterRecoveryError(verification.problems.join(' '), 'PERMISSION_DENIED');
  }
  if (!verification.ok || !verification.manifest) {
    throw new DisasterRecoveryError(`The backup failed verification: ${verification.problems.join(' ')}`, 'BACKUP_INVALID');
  }
  const manifest = verification.manifest;
  const target = options.targetDataDir;
  try {
    return await restoreVerified(options, verification, manifest, target);
  } catch (error) {
    // Anything already written stays where it is, journal included: the server refuses to start until the same restore
    // runs again with the right permissions and finishes.
    if (isAccessError(error)) throw accessDenied('The restore target', error);
    throw error;
  }
}

async function restoreVerified(options: RestoreCombinedOptions, verification: CombinedVerification, manifest: CombinedBackupManifest,
  target: string): Promise<RestoreCombinedResult> {
  const dbPath = path.join(target, DATABASE_FILE);
  await fs.mkdir(target, { recursive: true });
  // Before anything is written: the data directory and, if it already exists (a separate attachment mount), the
  // attachment directory must both be writable by this user. A refusal here leaves the target exactly as it was.
  for (const dir of [target, path.join(target, 'blobs')]) {
    if (!(await fs.stat(dir).catch(() => null))) continue;
    await fs.access(dir, fsConstants.W_OK | fsConstants.X_OK);
  }
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    if (await fs.stat(dbPath + suffix).catch(() => null)) {
      throw new DisasterRecoveryError('The target already contains a database. Restore into a new, empty data volume; existing data is never overwritten.', 'TARGET_NOT_EMPTY');
    }
  }
  const journalPath = path.join(target, RESTORE_JOURNAL_FILE);
  const journal = { setName: path.basename(options.setDir), serverId: manifest.serverId, sqliteSha256: manifest.sqlite.sha256, startedAt: new Date().toISOString(), phase: 'attachments' as 'attachments' | 'database' };
  const existingJournal = await fs.readFile(journalPath, 'utf8').then(text => JSON.parse(text) as typeof journal, () => null);
  if (existingJournal && existingJournal.sqliteSha256 !== manifest.sqlite.sha256) {
    throw new DisasterRecoveryError('A different restore into this target did not finish. Finish or discard that restore first.', 'OTHER_RESTORE_IN_PROGRESS');
  }
  await fs.writeFile(journalPath, JSON.stringify({ ...journal, resumed: Boolean(existingJournal) }, null, 2), { mode: 0o600, flush: true });

  const blobsDir = path.join(target, 'blobs');
  await fs.mkdir(blobsDir, { recursive: true });
  const attachments = { restored: 0, alreadyPresent: 0, quarantined: 0 };
  for (const blob of manifest.blobs) {
    const dest = path.join(blobsDir, `${blob.hash}.bin`);
    const source = path.join(options.setDir, 'blobs', `${blob.hash}.bin`);
    const existing = await fs.stat(dest).catch(() => null);
    let needsCopy = !existing;
    if (existing) {
      if (existing.size === blob.size && (await sha256File(dest)) === blob.sha256) {
        attachments.alreadyPresent++;
      } else {
        // Never delete: a damaged file is moved aside, as the running server does.
        const quarantine = path.join(blobsDir, 'quarantine');
        await fs.mkdir(quarantine, { recursive: true });
        await fs.rename(dest, path.join(quarantine, `${blob.hash}.${Date.now()}.bin`));
        attachments.quarantined++;
        needsCopy = true;
      }
    }
    if (needsCopy) {
      const partial = path.join(blobsDir, `.${blob.hash}.${randomBytes(8).toString('hex')}.bin.tmp`);
      const written = await copyWithDigest(source, partial);
      if (written !== blob.sha256) {
        await fs.rm(partial, { force: true });
        throw new DisasterRecoveryError(`Attachment ${blob.hash.slice(0, 12)} changed while it was restored.`, 'BLOB_RESTORE_MISMATCH');
      }
      await fs.rename(partial, dest);
      attachments.restored++;
    }
    if (blob.sidecar && !(await fs.stat(path.join(blobsDir, `${blob.hash}.json`)).catch(() => null))) {
      await fs.copyFile(path.join(options.setDir, 'blobs', `${blob.hash}.json`), path.join(blobsDir, `${blob.hash}.json`));
    }
  }
  await options.afterPhase?.('attachments');

  journal.phase = 'database';
  await fs.writeFile(journalPath, JSON.stringify(journal, null, 2), { mode: 0o600, flush: true });
  const staged = path.join(target, `.planaday-restore-${randomUUID()}.sqlite`);
  try {
    if ((await copyWithDigest(path.join(options.setDir, DATABASE_FILE), staged)) !== manifest.sqlite.sha256) {
      throw new DisasterRecoveryError('The database changed while it was restored.', 'SQLITE_RESTORE_MISMATCH');
    }
    let serverId = manifest.serverId;
    let syncEpoch = manifest.syncEpoch;
    const restored = new DatabaseSync(staged);
    try {
      const check = restored.prepare('PRAGMA quick_check').all() as Array<{ quick_check: string }>;
      if (check.length !== 1 || check[0].quick_check !== 'ok') throw new DisasterRecoveryError('The restored database failed its integrity check.', 'SQLITE_RESTORE_CORRUPT');
      if (options.newIdentity) {
        serverId = `srv_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
        syncEpoch = manifest.syncEpoch + 1;
        const set = restored.prepare('INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
        set.run('server_id', serverId);
        set.run('sync_epoch', String(syncEpoch));
      }
    } finally {
      restored.close();
    }
    await options.afterPhase?.('database');
    // The database appears under its real name last, in one rename.
    await fs.rename(staged, dbPath);
  } finally {
    await fs.rm(staged, { force: true });
  }
  await fs.rm(journalPath, { force: true });

  const final = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const facts = readSnapshotFacts(final);
    return {
      serverId: facts.serverId,
      syncEpoch: facts.syncEpoch,
      identityChanged: Boolean(options.newIdentity),
      resumed: Boolean(existingJournal),
      attachments,
      records: facts.tables.records ?? 0,
      warnings: verification.warnings,
    };
  } finally {
    final.close();
  }
}
