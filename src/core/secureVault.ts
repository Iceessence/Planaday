// Native builds use their OS vault. The browser vault stores encrypted entries under a non-extractable key.
// Legacy browser envelopes remain readable for migration.
import { db } from './db';
import { readBrowserCredential, writeBrowserCredential } from './browserCredentialVault';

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

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// --- Pure-JS FIPS 180-4 SHA-256, RFC 2104 HMAC-SHA256 & RFC 8439 ChaCha20 (Chrome 74+ safe, no BigInt) ---

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function rotl32(x: number, n: number): number {
  return (x << n) | (x >>> (32 - n));
}

function sha256Bytes(data: Uint8Array): Uint8Array {
  const len = data.length;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(data, 0);
  buf[len] = 0x80;
  const bitLen = len * 8;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function hmacSha256(key: Uint8Array, msg: Uint8Array): Uint8Array {
  const blockSize = 64;
  const k = key.length > blockSize ? sha256Bytes(key) : key;
  const ipad = new Uint8Array(blockSize);
  const opad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    const kb = i < k.length ? k[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  return sha256Bytes(concatBytes(opad, sha256Bytes(concatBytes(ipad, msg))));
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
