import Dexie from 'dexie';
import { db, updateSettings } from '../src/core/db';
import type { AppSettings } from '../src/core/types';

export async function seedLegacySettings(settings: AppSettings): Promise<void> {
  const raw = new Dexie(db.name);
  try {
    await raw.open();
    await raw.table('settings').put(settings);
  } finally { raw.close(); }
}

export async function seedProtectedSettings(settings: AppSettings): Promise<void> {
  await db.settings.put(settings);
  const { syncAuthToken, ntfyPushUrl } = settings;
  if (syncAuthToken || ntfyPushUrl) await updateSettings({ syncAuthToken, ntfyPushUrl });
}
