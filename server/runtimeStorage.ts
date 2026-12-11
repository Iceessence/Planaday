import fs from 'node:fs';
import path from 'node:path';

export class StartupConfigurationError extends Error {}

export function startupFailureMessage(error: unknown): string {
  if (error instanceof StartupConfigurationError) return error.message;
  switch ((error as NodeJS.ErrnoException | null)?.code) {
    case 'EACCES':
    case 'EPERM': return 'Permission denied. Check the service account and storage volume permissions.';
    case 'ENOSPC': return 'Storage is full. Verify available space on the database and attachment volumes.';
    case 'EROFS': return 'Storage is read-only. Check the database and attachment mounts.';
    case 'EADDRINUSE': return 'The configured server port is already in use.';
    case 'ERR_SQLITE_ERROR': return 'SQLite could not open or initialize the database. Check the database mount and verify your backup.';
    default: return 'Check the server configuration, storage and service permissions before retrying.';
  }
}

export function prepareServerStorage(dataDir: string, requireExisting: boolean) {
  const databasePath = path.join(dataDir, 'dayplana.sqlite');
  const blobDir = path.join(dataDir, 'blobs');
  // Prompt 1.12: a restore that did not finish leaves its journal here. Starting now would create a new, empty server
  // with a new identity, so refuse until the restore is completed (rerun it) or deliberately discarded.
  if (fs.existsSync(path.join(dataDir, '.planaday-restore.json'))) {
    throw new StartupConfigurationError('A database restore into this data directory did not finish. Run the restore again before starting the server.');
  }
  const existing = fs.statSync(databasePath, { throwIfNoEntry: false });
  if (!existing) {
    const previousDatabase = ['-wal', '-shm', '-journal'].some(suffix => fs.existsSync(databasePath + suffix));
    const existingAttachments = fs.existsSync(blobDir) && fs.readdirSync(blobDir).length > 0;
    if (requireExisting || previousDatabase || existingAttachments) {
      throw new StartupConfigurationError('The configured database is missing. Check the existing database volume before restarting.');
    }
  } else if (!existing.isFile() || existing.size === 0) {
    throw new StartupConfigurationError('The configured database file is invalid or empty. Check the mounted database before restarting.');
  }
  if (requireExisting && !fs.statSync(blobDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new StartupConfigurationError('The configured attachment directory is missing. Check the existing attachment mount before restarting.');
  }
  fs.mkdirSync(blobDir, { recursive: true });
  // Exercise the same write path the service will need before creating or opening SQLite.
  const probe = fs.mkdtempSync(path.join(blobDir, '.planaday-startup-'));
  fs.rmdirSync(probe);
  return { databasePath, blobDir };
}

export function watchStoragePath(location: string): () => boolean {
  const original = fs.statSync(location);
  return () => {
    try {
      const current = fs.statSync(location);
      if (current.dev !== original.dev || current.ino !== original.ino) return false;
      fs.accessSync(location, fs.constants.R_OK | fs.constants.W_OK | (current.isDirectory() ? fs.constants.X_OK : 0));
      return true;
    } catch {
      return false;
    }
  };
}
