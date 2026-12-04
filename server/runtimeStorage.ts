import fs from 'node:fs';
import path from 'node:path';

export function prepareServerStorage(dataDir: string, requireExisting: boolean) {
  const databasePath = path.join(dataDir, 'dayplana.sqlite');
  const blobDir = path.join(dataDir, 'blobs');
  // Prompt 1.12: a restore that did not finish leaves its journal here. Starting now would create a new, empty server
  // with a new identity, so refuse until the restore is completed (rerun it) or deliberately discarded.
  if (fs.existsSync(path.join(dataDir, '.planaday-restore.json'))) {
    throw new Error('A database restore into this data directory did not finish. Run the restore again before starting the server.');
  }
  const existing = fs.statSync(databasePath, { throwIfNoEntry: false });
  if (!existing) {
    const previousDatabase = ['-wal', '-shm', '-journal'].some(suffix => fs.existsSync(databasePath + suffix));
    const existingAttachments = fs.existsSync(blobDir) && fs.readdirSync(blobDir).length > 0;
    if (requireExisting || previousDatabase || existingAttachments) {
      throw new Error('The configured database is missing. Check the existing database volume before restarting.');
    }
  } else if (!existing.isFile() || existing.size === 0) {
    throw new Error('The configured database file is invalid or empty. Check the mounted database before restarting.');
  }
  if (requireExisting && !fs.statSync(blobDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('The configured attachment directory is missing. Check the existing attachment mount before restarting.');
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
