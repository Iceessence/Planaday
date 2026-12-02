// Prompt 1.6 (Part D): remember which release and schema ran before this one on this device, for diagnostics
// and recovery. Device-local, never synced or backed up as settings, and holds no personal data.
import { PLANADAY_RELEASE } from './releaseInfo';

export const RELEASE_HISTORY_KEY = 'planaday.release-history.v1';

export interface ReleaseHistory {
  currentVersion: string;
  currentSchema: number;
  currentSince: string;
  previousVersion: string | null;
  previousSchema: number | null;
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readReleaseHistory(): ReleaseHistory | null {
  try {
    const raw = storage()?.getItem(RELEASE_HISTORY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReleaseHistory>;
    if (typeof parsed.currentVersion !== 'string' || typeof parsed.currentSchema !== 'number') return null;
    return {
      currentVersion: parsed.currentVersion,
      currentSchema: parsed.currentSchema,
      currentSince: typeof parsed.currentSince === 'string' ? parsed.currentSince : '',
      previousVersion: typeof parsed.previousVersion === 'string' ? parsed.previousVersion : null,
      previousSchema: typeof parsed.previousSchema === 'number' ? parsed.previousSchema : null,
    };
  } catch {
    return null;
  }
}

/** Called once at startup. Never throws; storage problems only mean diagnostics show "unknown". */
export function recordReleaseHistory(now = new Date()): ReleaseHistory | null {
  const existing = readReleaseHistory();
  const version: string = PLANADAY_RELEASE.version;
  const schema: number = PLANADAY_RELEASE.indexedDbSchemaVersion;
  if (existing && existing.currentVersion === version && existing.currentSchema === schema) return existing;
  const next: ReleaseHistory = {
    currentVersion: version,
    currentSchema: schema,
    currentSince: now.toISOString(),
    previousVersion: existing?.currentVersion ?? null,
    previousSchema: existing?.currentSchema ?? null,
  };
  try {
    storage()?.setItem(RELEASE_HISTORY_KEY, JSON.stringify(next));
  } catch {
    return existing;
  }
  return next;
}
