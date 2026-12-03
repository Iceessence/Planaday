// Native builds use their OS vault. The browser vault stores encrypted entries under a non-extractable key.
// Legacy browser envelopes remain readable for migration.
import { db } from './db';
import { readBrowserCredential, writeBrowserCredential } from './browserCredentialVault';
import { concatBytes, constantTimeEqual, hmacSha256, sha256Bytes } from './portableCrypto';

const VAULT_KEY_ID = 'device-vault-key-v1';
const VAULT_STORE_ID = 'device-vault-secrets-v1';

interface VaultKeyEntry {
  id: string;
  rawKeyB64?: string;
  cryptoKey?: CryptoKey;
}

interface VaultCipherEnvelope {
  alg?: 'aes-gcm' | 'chacha20-hmac-sha256';
  ivB64: string;
  ctB64: string;
  macB64?: string;
  updatedAt: string;
}

interface VaultStoreEntry {
  id: string;
  secrets: Record<string, VaultCipherEnvelope>;
}

interface AndroidSecureVault {
  readSecret(input: { scope: string; name: string }): Promise<{ found: boolean; value: string }>;
  writeSecret(input: { scope: string; name: string; value: string; ifMissing?: boolean }): Promise<{ value: string }>;
  deleteSecret?(input: { scope: string; name: string }): Promise<{ deleted: boolean }>;
}

interface DesktopSecureVault {
  status(): Promise<{ available: boolean }>;
  read(input: { scope: string; name: string }): Promise<{ found: boolean; value: string }>;
  write(input: { scope: string; name: string; value: string; ifMissing?: boolean }): Promise<{ value: string }>;
  remove(input: { scope: string; name: string }): Promise<{ deleted: boolean }>;
}

/** Where device secrets live. Android Keystore and Windows DPAPI are operating-system protected. */
export type VaultBackend = 'android-keystore' | 'windows-dpapi' | 'webcrypto-indexeddb';

interface NativeVault {
  backend: Exclude<VaultBackend, 'webcrypto-indexeddb'>;
  read(scope: string, name: string): Promise<{ found: boolean; value: string }>;
  write(scope: string, name: string, value: string, ifMissing?: boolean): Promise<{ value: string }>;
  remove(scope: string, name: string): Promise<void>;
}

function getAndroidVault(): AndroidSecureVault | undefined {
  if (typeof window === 'undefined') return undefined;
  const { Capacitor } = window as unknown as {
    Capacitor?: { getPlatform?(): string; Plugins?: { PlanadaySecureVault?: AndroidSecureVault } };
  };
  if (Capacitor?.getPlatform?.() === 'android') return Capacitor.Plugins?.PlanadaySecureVault;
}

let desktopVaultProbe: Promise<DesktopSecureVault | undefined> | null = null;

function getDesktopVault(): Promise<DesktopSecureVault | undefined> {
  if (typeof window === 'undefined') return Promise.resolve(undefined);
  const bridge = (window as unknown as { dayplanaDesktop?: { vault?: DesktopSecureVault } }).dayplanaDesktop?.vault;
  if (!bridge) return Promise.resolve(undefined);
  desktopVaultProbe ??= bridge.status().then(state => state.available ? bridge : undefined, () => undefined);
  void desktopVaultProbe.then(result => { if (!result) desktopVaultProbe = null; });
  return desktopVaultProbe;
}

async function getNativeVault(): Promise<NativeVault | undefined> {
  const android = getAndroidVault();
  if (android) {
    return {
      backend: 'android-keystore',
      read: (scope, name) => android.readSecret({ scope, name }),
      write: (scope, name, value, ifMissing) => android.writeSecret({ scope, name, value, ifMissing }),
      remove: async (scope, name) => {
        if (android.deleteSecret) await android.deleteSecret({ scope, name });
        else await android.writeSecret({ scope, name, value: '' });
      },
    };
  }
  if (typeof window !== 'undefined' && (window as unknown as { Capacitor?: { getPlatform?(): string } }).Capacitor?.getPlatform?.() === 'android') {
    throw new Error('Android credential storage is unavailable.');
  }
  const desktop = await getDesktopVault();
  if (desktop) {
    return {
      backend: 'windows-dpapi',
      read: (scope, name) => desktop.read({ scope, name }),
      write: (scope, name, value, ifMissing) => desktop.write({ scope, name, value, ifMissing }),
      remove: async (scope, name) => { await desktop.remove({ scope, name }); },
    };
  }
  if (typeof window !== 'undefined' && 'dayplanaDesktop' in window) throw new Error('Windows credential storage is unavailable.');
  return undefined;
}

export async function getVaultBackend(): Promise<VaultBackend> {
  return (await getNativeVault())?.backend ?? 'webcrypto-indexeddb';
}

async function removeLegacySecret(name: string): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const store = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
    if (!store?.secrets?.[name]) return;
    delete store.secrets[name];
    await db.settings.put(store as never);
  });
}

function b64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// --- Pure-JS RFC 8439 ChaCha20 (Chrome 74+ safe, no BigInt). SHA-256 and HMAC live in portableCrypto. ---

function rotl32(x: number, n: number): number {
  return (x << n) | (x >>> (32 - n));
}

function chacha20QuarterRound(x: Uint32Array, a: number, b: number, c: number, d: number): void {
  x[a] = (x[a] + x[b]) >>> 0;
  x[d] = rotl32(x[d] ^ x[a], 16);
  x[c] = (x[c] + x[d]) >>> 0;
  x[b] = rotl32(x[b] ^ x[c], 12);
  x[a] = (x[a] + x[b]) >>> 0;
  x[d] = rotl32(x[d] ^ x[a], 8);
  x[c] = (x[c] + x[d]) >>> 0;
  x[b] = rotl32(x[b] ^ x[c], 7);
}

function chacha20Block(key: Uint8Array, counter: number, nonce: Uint8Array): Uint8Array {
  const keyView = new DataView(key.buffer, key.byteOffset, key.byteLength);
  const nonceView = new DataView(nonce.buffer, nonce.byteOffset, nonce.byteLength);
  const state = new Uint32Array(16);
  state[0] = 0x61707865;
  state[1] = 0x3320646e;
  state[2] = 0x79622d32;
  state[3] = 0x6b206574;
  for (let i = 0; i < 8; i++) state[4 + i] = keyView.getUint32(i * 4, true);
  state[12] = counter >>> 0;
  state[13] = nonceView.getUint32(0, true);
  state[14] = nonceView.getUint32(4, true);
  state[15] = nonceView.getUint32(8, true);

  const work = new Uint32Array(state);
  for (let round = 0; round < 10; round++) {
    chacha20QuarterRound(work, 0, 4, 8, 12);
    chacha20QuarterRound(work, 1, 5, 9, 13);
    chacha20QuarterRound(work, 2, 6, 10, 14);
    chacha20QuarterRound(work, 3, 7, 11, 15);
    chacha20QuarterRound(work, 0, 5, 10, 15);
    chacha20QuarterRound(work, 1, 6, 11, 12);
    chacha20QuarterRound(work, 2, 7, 8, 13);
    chacha20QuarterRound(work, 3, 4, 9, 14);
  }

  const out = new Uint8Array(64);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 16; i++) {
    outView.setUint32(i * 4, (work[i] + state[i]) >>> 0, true);
  }
  return out;
}

function chacha20Xor(key: Uint8Array, nonce: Uint8Array, initialCounter: number, input: Uint8Array): Uint8Array {
  const out = new Uint8Array(input.length);
  let counter = initialCounter >>> 0;
  for (let offset = 0; offset < input.length; offset += 64) {
    const ks = chacha20Block(key, counter++, nonce);
    const chunk = Math.min(64, input.length - offset);
    for (let i = 0; i < chunk; i++) out[offset + i] = input[offset + i] ^ ks[i];
  }
  return out;
}

function deriveFallbackSubkeys(masterKey: Uint8Array): { encKey: Uint8Array; macKey: Uint8Array } {
  const encLabel = new TextEncoder().encode('planaday-vault-enc-v1');
  const macLabel = new TextEncoder().encode('planaday-vault-mac-v1');
  return {
    encKey: sha256Bytes(concatBytes(masterKey, encLabel)),
    macKey: sha256Bytes(concatBytes(masterKey, macLabel)),
  };
}

async function getLegacyVaultKey(): Promise<VaultKeyEntry | undefined> {
  return (await db.settings.get(VAULT_KEY_ID)) as unknown as VaultKeyEntry | undefined;
}

export async function saveVaultSecret(secretName: string, plaintext: string): Promise<void> {
  const name = secretName.trim();
  if (!name) return;
  const value = plaintext.trim();
  await writeVaultEntry(db.name, name, value);
  const stored = await readCurrentVaultEntry(db.name, name);
  if (value ? stored.status !== 'found' || stored.value !== value : stored.status !== 'missing') {
    throw new Error('Credential storage could not verify the saved value.');
  }
  await removeLegacySecret(name).catch(() => undefined);
}

export async function loadVaultSecret(secretName: string): Promise<string> {
  const name = secretName.trim();
  if (!name) return '';
  try {
    const current = await readCurrentVaultEntry(db.name, name);
    if (current.status === 'found') return current.value;
    if (current.status === 'unreadable') return '';
    const legacy = await loadLegacySecret(name);
    if (legacy) await saveVaultSecret(name, legacy).catch(() => undefined);
    return legacy;
  } catch {
    return '';
  }
}

async function loadLegacySecret(name: string): Promise<string> {
  const store = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
  const env = store?.secrets?.[name];
  if (!env) return '';

  if (env.alg === 'chacha20-hmac-sha256') {
    try {
      if (!env.macB64) return '';
      const saved = await getLegacyVaultKey();
      if (!saved?.rawKeyB64) return '';
      const masterKey = b64ToBytes(saved.rawKeyB64);
      if (masterKey.length !== 32) return '';
      const { encKey, macKey } = deriveFallbackSubkeys(masterKey);
      const nonce = b64ToBytes(env.ivB64);
      const ct = b64ToBytes(env.ctB64);
      const providedMac = b64ToBytes(env.macB64);
      if (nonce.length !== 12 || providedMac.length !== 32) return '';
      const expectedMac = hmacSha256(macKey, concatBytes(nonce, ct));
      if (!constantTimeEqual(expectedMac, providedMac)) return '';
      const plainBytes = chacha20Xor(encKey, nonce, 1, ct);
      return new TextDecoder().decode(plainBytes);
    } catch {
      return '';
    }
  }

  if (!globalThis.crypto?.subtle) return '';
  try {
    const saved = await getLegacyVaultKey();
    const key = saved?.cryptoKey ?? (saved?.rawKeyB64 ? await crypto.subtle.importKey(
      'raw', b64ToBytes(saved.rawKeyB64) as Uint8Array<ArrayBuffer>, 'AES-GCM', false, ['decrypt'],
    ) : undefined);
    if (!key) return '';
    const iv = b64ToBytes(env.ivB64);
    const ct = b64ToBytes(env.ctB64);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ct as unknown as BufferSource
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return '';
  }
}

export async function hasVaultSecret(secretName: string): Promise<boolean> {
  return Boolean(await loadVaultSecret(secretName));
}

export async function deleteVaultSecret(secretName: string): Promise<void> {
  await saveVaultSecret(secretName, '');
}

/** On Android and Windows, move every remaining browser-vault entry into the protected vault (verified). */
export async function migrateLegacyVaultEntries(): Promise<{ migrated: number; remaining: number }> {
  if (!(await getNativeVault())) return { migrated: 0, remaining: 0 };
  const store = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
  const names = Object.keys(store?.secrets ?? {});
  for (const name of names) await loadVaultSecret(name).catch(() => '');
  const after = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
  const remaining = Object.keys(after?.secrets ?? {}).length;
  return { migrated: names.length - remaining, remaining };
}

export type VaultEntryStatus = 'found' | 'missing' | 'unreadable';

async function readCurrentVaultEntry(scope: string, name: string): Promise<{ status: VaultEntryStatus; value: string }> {
  try {
    const native = await getNativeVault();
    if (!native) return readBrowserCredential(scope, name);
    const entry = await native.read(scope, name);
    return entry.found && entry.value ? { status: 'found', value: entry.value } : { status: 'missing', value: '' };
  } catch {
    return { status: 'unreadable', value: '' };
  }
}

/** Legacy browser envelopes are readable by their original scope during migration. */
export async function readVaultEntry(scope: string, name: string): Promise<{ status: VaultEntryStatus; value: string }> {
  const current = await readCurrentVaultEntry(scope, name);
  if (current.status !== 'missing' || scope !== db.name || await getNativeVault()) return current;
  const store = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
  if (!store?.secrets?.[name]) return current;
  const value = await loadLegacySecret(name);
  return value ? { status: 'found', value } : { status: 'unreadable', value: '' };
}

export async function writeVaultEntry(scope: string, name: string, value: string): Promise<void> {
  const native = await getNativeVault();
  if (!native) return writeBrowserCredential(scope, name, value);
  if (value) await native.write(scope, name, value);
  else await native.remove(scope, name);
}
