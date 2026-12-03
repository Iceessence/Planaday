import Dexie from 'dexie';

interface Ciphertext {
  id: string;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

const browserVault = new Dexie('planaday-browser-credential-vault');
browserVault.version(1).stores({ keys: 'id', entries: 'id' });
const keys = browserVault.table<{ id: string; key: CryptoKey }, string>('keys');
const entries = browserVault.table<Ciphertext, string>('entries');

async function encryptionKey(): Promise<CryptoKey> {
  const existing = await keys.get('device');
  if (existing) return existing.key;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  try {
    await keys.add({ id: 'device', key });
  } catch (error) {
    // Another window may have created the key while this one was generating it.
    const concurrent = await keys.get('device').catch(() => undefined);
    if (concurrent) return concurrent.key;
    throw error;
  }
  return key;
}

function entryId(scope: string, name: string): string {
  return JSON.stringify([scope, name]);
}

export async function readBrowserCredential(scope: string, name: string): Promise<{
  status: 'found' | 'missing' | 'unreadable'; value: string;
}> {
  const id = entryId(scope, name);
  try {
    const record = await entries.get(id);
    if (!record) return { status: 'missing', value: '' };
    const existing = await keys.get('device');
    if (!existing || !globalThis.crypto?.subtle) return { status: 'unreadable', value: '' };
    const clear = await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: record.iv, additionalData: new TextEncoder().encode(id),
    }, existing.key, record.data);
    return { status: 'found', value: new TextDecoder().decode(clear) };
  } catch {
    return { status: 'unreadable', value: '' };
  }
}

export async function writeBrowserCredential(scope: string, name: string, value: string): Promise<void> {
  const id = entryId(scope, name);
  if (!value) {
    await entries.delete(id);
    return;
  }
  if (!globalThis.crypto?.subtle) throw new Error('Open Planaday over HTTPS or in the installed app to save this sign-in or credential.');
  const key = await encryptionKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({
    name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(id),
  }, key, new TextEncoder().encode(value));
  await entries.put({ id, iv, data });
}
