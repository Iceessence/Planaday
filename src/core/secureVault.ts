// On-device encrypted secret vault backed by IndexedDB (db.settings non-synced keys)
// Stores Navidrome passwords, Home Assistant Long-Lived Access Tokens & BYOK AI API keys encrypted at rest
// so they NEVER live in plaintext synced settings, records, backups, or localStorage!
// - Uses Web Crypto AES-256-GCM (preferring non-extractable CryptoKey) in Secure Contexts
//   (HTTPS, localhost, Electron desktop, Android Capacitor WebView).
// - Automatically falls back to pure-JS RFC 8439 ChaCha20 + HMAC-SHA256 (Encrypt-then-MAC)
//   on plain LAN HTTP origins (e.g. http://192.168.x.x:3005) where browsers hide crypto.subtle.

import { db } from './db';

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
  const desktop = await getDesktopVault();
  if (desktop) {
    return {
      backend: 'windows-dpapi',
      read: (scope, name) => desktop.read({ scope, name }),
      write: (scope, name, value, ifMissing) => desktop.write({ scope, name, value, ifMissing }),
      remove: async (scope, name) => { await desktop.remove({ scope, name }); },
    };
  }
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

function bytesToB64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return btoa(out);
}

function b64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(out);
  } else {
    for (let i = 0; i < length; i++) out[i] = Math.floor(Math.random() * 256);
  }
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

async function getOrCreateRawMasterKey(): Promise<Uint8Array> {
  const existing = (await db.settings.get(VAULT_KEY_ID)) as unknown as VaultKeyEntry | undefined;
  if (existing?.rawKeyB64) {
    try {
      const decoded = b64ToBytes(existing.rawKeyB64);
      if (decoded.length === 32) return decoded;
    } catch {
      // regenerate below
    }
  }
  const raw = randomBytes(32);
  await db.settings.put({
    ...(existing ?? {}),
    id: VAULT_KEY_ID,
    rawKeyB64: bytesToB64(raw),
  } as never);
  return raw;
}

async function getOrCreateAesKey(): Promise<CryptoKey | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;

  const existing = (await db.settings.get(VAULT_KEY_ID)) as unknown as VaultKeyEntry | undefined;
  if (existing?.cryptoKey) return existing.cryptoKey;
  if (existing?.rawKeyB64) {
    try {
      const raw = b64ToBytes(existing.rawKeyB64);
      return await subtle.importKey('raw', raw as unknown as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    } catch {
      // fall through to recreate
    }
  }

  // Try non-extractable CryptoKey in IndexedDB first (ideal in real Chromium/WebView),
  // falling back to generated raw bytes when structured-clone CryptoKey is unsupported (e.g., fake-indexeddb in tests).
  try {
    const nonExtractable = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await db.settings.put({ id: VAULT_KEY_ID, cryptoKey: nonExtractable } as never);
    return nonExtractable;
  } catch {
    const raw = randomBytes(32);
    const key = await subtle.importKey('raw', raw as unknown as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    await db.settings.put({ id: VAULT_KEY_ID, rawKeyB64: bytesToB64(raw) } as never);
    return key;
  }
}

export async function saveVaultSecret(secretName: string, plaintext: string): Promise<void> {
  const cleanName = secretName.trim();
  if (!cleanName) return;
  const trimmed = plaintext.trim();
  const native = await getNativeVault();
  if (native) {
    if (trimmed) await native.write(db.name, cleanName, trimmed);
    else await native.remove(db.name, cleanName);
    await removeLegacySecret(cleanName).catch(() => undefined);
    return;
  }
  const store = ((await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined) ?? {
    id: VAULT_STORE_ID,
    secrets: {},
  };

  if (!trimmed) {
    delete store.secrets[cleanName];
    await db.settings.put(store as never);
    return;
  }

  const plaintextBytes = new TextEncoder().encode(trimmed);
  const key = await getOrCreateAesKey();
  if (key && globalThis.crypto?.subtle) {
    const iv = randomBytes(12);
    const cipher = await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      plaintextBytes as unknown as BufferSource
    );
    store.secrets[cleanName] = {
      alg: 'aes-gcm',
      ivB64: bytesToB64(iv),
      ctB64: bytesToB64(new Uint8Array(cipher)),
      updatedAt: new Date().toISOString(),
    };
    await db.settings.put(store as never);
    return;
  }

  // Fallback for non-HTTPS LAN origins (e.g. http://192.168.x.x:3005) where browsers disable crypto.subtle
  const masterKey = await getOrCreateRawMasterKey();
  const { encKey, macKey } = deriveFallbackSubkeys(masterKey);
  const nonce = randomBytes(12);
  const ct = chacha20Xor(encKey, nonce, 1, plaintextBytes);
  const mac = hmacSha256(macKey, concatBytes(nonce, ct));
  store.secrets[cleanName] = {
    alg: 'chacha20-hmac-sha256',
    ivB64: bytesToB64(nonce),
    ctB64: bytesToB64(ct),
    macB64: bytesToB64(mac),
    updatedAt: new Date().toISOString(),
  };
  await db.settings.put(store as never);
}

export async function loadVaultSecret(secretName: string): Promise<string> {
  const name = secretName.trim();
  const native = await getNativeVault();
  if (!native) return loadLegacySecret(name);
  if (!name) return '';
  try {
    const existing = await native.read(db.name, name);
    if (existing.found) return existing.value;
    const legacy = await loadLegacySecret(name);
    if (!legacy) return '';
    // Prompt 1.6: the legacy copy is removed only after the protected copy reads back identically.
    const installed = await native.write(db.name, name, legacy, true);
    const check = await native.read(db.name, name);
    if (check.found && check.value === installed.value) await removeLegacySecret(name).catch(() => undefined);
    return installed.value;
  } catch {
    // An unreadable protected entry falls back to a legacy copy if one still exists.
    return loadLegacySecret(name).catch(() => '');
  }
}

async function loadLegacySecret(name: string): Promise<string> {
  const store = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
  const env = store?.secrets?.[name];
  if (!env) return '';

  if (env.alg === 'chacha20-hmac-sha256') {
    try {
      if (!env.macB64) return '';
      const masterKey = await getOrCreateRawMasterKey();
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

  const key = await getOrCreateAesKey();
  if (!key || !globalThis.crypto?.subtle) return '';
  try {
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
  if (await getNativeVault()) return Boolean(await loadVaultSecret(secretName));
  const store = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
  return Boolean(store?.secrets?.[secretName.trim()]);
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

/**
 * Prompt 1.6 credential store primitives. `scope` is the account database name; the browser vault can only
 * serve the active database. Unlike loadVaultSecret, these report a damaged or undecryptable entry as
 * "unreadable" instead of "missing", so callers never mistake a lost device key for "no credential".
 */
export async function readVaultEntry(scope: string, name: string): Promise<{ status: VaultEntryStatus; value: string }> {
  const native = await getNativeVault();
  if (native) {
    try {
      const entry = await native.read(scope, name);
      return entry.found && entry.value ? { status: 'found', value: entry.value } : { status: 'missing', value: '' };
    } catch {
      return { status: 'unreadable', value: '' };
    }
  }
  if (scope !== db.name) throw new Error('The browser vault can only read the active account database.');
  const store = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
  if (!store?.secrets?.[name]) return { status: 'missing', value: '' };
  const value = await loadLegacySecret(name);
  return value ? { status: 'found', value } : { status: 'unreadable', value: '' };
}

/** Writes (or, for an empty value, removes) a protected entry. Throws if the vault refuses. */
export async function writeVaultEntry(scope: string, name: string, value: string): Promise<void> {
  const native = await getNativeVault();
  if (native) {
    if (value) await native.write(scope, name, value);
    else await native.remove(scope, name);
    return;
  }
  if (scope !== db.name) throw new Error('The browser vault can only write the active account database.');
  await saveVaultSecret(name, value);
}
