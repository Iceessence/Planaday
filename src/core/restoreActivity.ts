// 2.4.1A1-M1: whether a backup restore (or its undo) is being applied right now, so an automatic update never
// interrupts one. A small module of its own so the update bootstrap can read it without loading the restore code.
let running = 0;

/** Marks a restore as running. Call the returned function once when it ends, however it ends. */
export function beginBackupRestore(): () => void {
  running += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    running -= 1;
  };
}

export function backupRestoreInProgress(): boolean {
  return running > 0;
}
